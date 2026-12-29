import fs from 'node:fs/promises';
import path from 'node:path';

import type { AgentRun } from '@zhuixun/shared';
import { z } from 'zod';

import type { DelegatedRun } from '@/agent/tools/delegation/subagent-tools';
import { MAX_RUN_ATTEMPTS } from '@/agent/tools/delegation/threads';
import {
    type ApplyProposal,
    type ProposalEdit,
    ProposalConflict,
    proposalFingerprint
} from '@/agent/tools/delegation/worker-proposal';
import { SerialQueue, writeJsonAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { type TaskBatchResult, type TaskUpdateInput, getTaskStore } from '@/modules/tasks';
import { quarantineCorrupt } from '@/platform/fs/quarantine';
import { createLogger } from '@/platform/logging/index';

import { clearThreads, threadStatus } from './threads';

const log = createLogger('Delegation');
const queue = new SerialQueue();
const active = new Map<string, AbortController>();
const applying = new Set<string>();
const file = () => path.join(paths.sessionsDir(), '.delegation', 'runs.json');
const pending = (r: Pick<AgentRun, 'state'>) => r.state === 'running' || r.state === 'queued';
type RecordRow = DelegatedRun & { fingerprint?: string; collected?: boolean };
type Latest = Pick<AgentRun, 'id' | 'sessionId' | 'taskId' | 'state' | 'acceptance'> & {
    collected?: boolean;
    mode?: AgentRun['mode'];
    reviewPassed?: boolean;
};
interface Ledger {
    // 展示历史会裁剪，未领取凭据必须独立持久化，包含未关联清单的委派。
    outstanding?: { id: string; sessionId: string; turnId: string }[];
    reviewRequired?: { sessionId: string; taskId: string }[];
    history: RecordRow[];
    latest: Latest[];
    // 仅保留 Worker 版本关系和验收结果，展示历史被裁剪不影响跨轮交付。
    workers?: Pick<AgentRun, 'id' | 'sessionId' | 'taskId' | 'retryOf' | 'state'>[];
}
function sameTask(a: Latest, b: Latest) {
    return a.sessionId === b.sessionId && a.taskId === b.taskId;
}
function latestFor(db: Ledger, row: Latest) {
    return db.latest.find((r) => sameTask(r, row));
}
// 清单与目标复用同一取证条件。发现问题也可以正常结束，但不能据此验收。
function reviewPassed(row: DelegatedRun) {
    const lines = row.result?.trim().split('\n') ?? [];
    return (
        !row.automation &&
        row.mode === 'review' &&
        row.state === 'completed' &&
        !!row.evidence?.some((source) => source.trim()) &&
        lines.pop()?.trim() === '<review_pass>' &&
        lines.some((line) => line.trim() && line.trim() !== '<review_pass>')
    );
}
function track(db: Ledger, row: DelegatedRun) {
    if (row.mode === 'propose' && row.sessionId && !row.automation) {
        const workers = (db.workers ??= []);
        const { id, sessionId, taskId, retryOf, state } = row;
        const existing = workers.find((w) => w.id === id);
        if (existing) existing.state = state;
        else workers.push({ id, sessionId, taskId, retryOf, state });
    }
    if (!row.taskId || !row.sessionId || row.automation) return;
    const { id, sessionId, taskId, state, acceptance } = row;
    const current = latestFor(db, row);
    // 同一提案应用时保留领取凭据，重派的新版本必须重新领取。
    const record = {
        id,
        sessionId,
        taskId,
        state,
        acceptance,
        mode: row.mode,
        reviewPassed: reviewPassed(row),
        collected: current?.id === id && current.collected === true
    };
    if (current) Object.assign(current, record);
    else db.latest.push(record);
}
// 历史、验收索引和提案链共享身份与状态；先验证再遍历，损坏时允许显式隔离。
const identity = z.object({
    id: z.string().min(1),
    sessionId: z.string().optional(),
    taskId: z.string().optional(),
    retryOf: z.string().optional(),
    state: z.enum([
        'proposed',
        'applying',
        'denied',
        'conflict',
        'queued',
        'running',
        'interrupted',
        'completed',
        'failed',
        'canceled'
    ]),
    acceptance: z.string().optional()
});
const ledgerSchema = z.object({
    reviewRequired: z.array(z.object({ sessionId: z.string(), taskId: z.string() })).optional(),
    outstanding: z.array(z.object({ id: z.string(), sessionId: z.string(), turnId: z.string() })).optional(),
    history: z.array(
        identity.extend({
            turnId: z.string().optional(),
            evidence: z.array(z.string()).optional(),
            collected: z.boolean().optional(),
            mode: z.enum(['task', 'review', 'propose']).optional(),
            name: z.string(),
            description: z.string(),
            model: z.string(),
            tools: z.array(z.string()),
            createdAt: z.number(),
            steps: z.number(),
            attempt: z.number(),
            automation: z.boolean()
        })
    ),
    latest: z.array(
        identity.extend({
            mode: z.enum(['task', 'review', 'propose']).optional(),
            reviewPassed: z.boolean().optional(),
            collected: z.boolean().optional(),
            sessionId: z.string().min(1),
            taskId: z.string().min(1)
        })
    ),
    workers: z.array(identity).optional()
});
async function load(): Promise<Ledger> {
    let data: string;
    try {
        data = await fs.readFile(file(), 'utf8');
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { history: [], latest: [] };
        throw e;
    }
    const db: Ledger = JSON.parse(data);
    if (!ledgerSchema.safeParse(db).success) throw new SyntaxError('委派记录格式错误');
    if (!db.workers)
        db.workers = db.history
            .filter((r) => r.mode === 'propose' && !r.automation)
            .reverse()
            .map(({ id, sessionId, taskId, retryOf, state }) => ({ id, sessionId, taskId, retryOf, state }));
    for (const row of db.history) {
        if ((pending(row) && !active.has(row.id)) || (row.state === 'applying' && !applying.has(row.id))) {
            row.state = 'interrupted';
            if (!row.taskId || latestFor(db, row)?.id === row.id) track(db, row);
        }
    }
    return db;
}
async function save(db: Ledger) {
    // 展示历史可以裁剪，清单验收的最新版本独立保留。一次原子替换避免进度和版本分开提交。
    let finished = 0;
    const history = db.history.filter(
        (r) => pending(r) || r.state === 'applying' || r.state === 'proposed' || ++finished <= 100
    );
    // 只回收已退出历史、无清单或重试引用的失败终态。已完成提案仍可能被旧目标验收，
    // latest 缺失则会被视为未委派，二者都不能仅因超过展示数量而删除。
    const retained = new Set(history.map((row) => row.id));
    for (const row of db.workers ?? []) if (row.retryOf) retained.add(row.retryOf);
    const workers = db.workers?.filter(
        (w) =>
            w.taskId ||
            w.retryOf ||
            retained.has(w.id) ||
            !['failed', 'interrupted', 'canceled', 'conflict', 'denied'].includes(w.state)
    );
    await writeJsonAtomic(
        file(),
        {
            // 来源摘录只随内存中的首次领取交付，写盘副本不能泄露网页片段。
            history: history.map(({ sources: _, independent: _flag, sourcesTruncated: _more, ...row }) => row),
            latest: db.latest,
            workers,
            outstanding: db.outstanding,
            reviewRequired: db.reviewRequired
        },
        { mode: 0o600 }
    );
}
function retryable(db: Ledger, row: AgentRun) {
    return (
        !!row.sessionId &&
        !row.acceptance &&
        !row.automation &&
        ['failed', 'interrupted', 'canceled', 'conflict', 'denied'].includes(row.state) &&
        row.attempt < MAX_RUN_ATTEMPTS &&
        !db.history.some((r) => r.retryOf === row.id) &&
        (!row.taskId || latestFor(db, row)?.id === row.id)
    );
}
// 同一清单项以最新 Worker 为准。无清单时只允许显式 retryOf 链替换旧提案。
export function unresolvedProposals(sessionId: string, ids: string[]) {
    return queue.run(async () => {
        const db = await load();
        const workers = db.workers?.filter((r) => r.sessionId === sessionId) ?? [];
        const byId = new Map(workers.map((w) => [w.id, w]));
        const newest = new Map(workers.filter((w) => w.taskId).map((w) => [w.taskId, w]));
        const retries = new Map(workers.filter((w) => w.retryOf).map((w) => [w.retryOf, w]));
        return ids.filter((id) => {
            let w = byId.get(id);
            if (w?.taskId) w = newest.get(w.taskId);
            else for (let i = 0; i < 2 && w; i++) w = retries.get(w.id) ?? w;
            return w?.state !== 'completed';
        });
    });
}
export const listRuns = () =>
    queue.run(async () => {
        const db = await load();
        return db.history.map((r) => {
            const status = threadStatus(r);
            const canRetry = retryable(db, r);
            const view: RecordRow = {
                ...r,
                canRetry,
                parentWaiting: status.parentWaiting,
                canResume: !!status.canResume && !r.acceptance && (r.state === 'completed' || canRetry)
            };
            // 外部执行器确认退出前仍占用运行槽，不能向调用方谎报已经停止。
            if (pending(r) && active.get(r.id)?.signal.aborted) view.error = '已请求取消，等待底层执行退出';
            delete view.fingerprint;
            delete view.evidence;
            delete view.independent;
            // 片段只随本轮有效领取返回，不能通过记录列表重读已失效的网页材料。
            delete view.sources;
            delete view.sourcesTruncated;
            delete view.collected;
            delete view.turnId;
            return view;
        });
    });
export function cancelRun(id: string) {
    const target = active.get(id);
    if (!target || target.signal.aborted) return false;
    target.abort();
    return true;
}
export function clearRuns(sessionId?: string, rewind = false) {
    clearThreads(sessionId);
    return queue.run(async () => {
        const db = await load();
        const remove = (r: Latest) => sessionId === undefined || r.sessionId === sessionId;
        const kept = db.history.filter((r) => !remove(r));
        const unclaimed = db.outstanding?.filter((r) => sessionId !== undefined && r.sessionId !== sessionId);
        if (
            unclaimed?.length === db.outstanding?.length &&
            kept.length === db.history.length &&
            !db.reviewRequired?.some((r) => sessionId === undefined || r.sessionId === sessionId) &&
            !db.latest.some(remove) &&
            !db.workers?.some(remove)
        )
            return;
        db.outstanding = unclaimed;
        if (!rewind)
            db.reviewRequired = db.reviewRequired?.filter((r) => sessionId !== undefined && r.sessionId !== sessionId);
        db.workers = db.workers?.filter((w) => !remove(w));
        for (const row of db.history) if (remove(row)) cancelRun(row.id);
        db.history = kept;
        // 回滚后清单仍在，不能因展示记录删除而把失效的交付判为成功。
        if (rewind) {
            for (const r of db.latest)
                if (remove(r)) {
                    r.state = 'interrupted';
                    delete r.acceptance;
                }
        } else db.latest = db.latest.filter((r) => !remove(r));
        await save(db);
    });
}
// 调用处已提交文件和会话变更。附属记录损坏应单独报告，不覆盖已提交的结果。
export async function cleanupRuns(sessionId?: string, rewind = false) {
    try {
        await clearRuns(sessionId, rewind);
    } catch {
        log.warn('会话已更新，子任务记录清理失败，请检查记录文件');
    }
}
// 复核派发被前置校验拒绝时也要保留清单的复核要求，否则 TaskUpdate 会将它视为普通未委派事项。
export function requireReview(sessionId: string, taskId: string) {
    return queue.run(async () => {
        const db = await load();
        if (db.reviewRequired?.some((r) => r.sessionId === sessionId && r.taskId === taskId)) return;
        if (!(await getTaskStore().list(sessionId)).some((t) => t.id === taskId && t.status !== 'completed')) return;
        (db.reviewRequired ??= []).push({ sessionId, taskId });
        await save(db);
    });
}
export function startRun(row: DelegatedRun, controller: AbortController) {
    return queue.run(async () => {
        if (row.automation && (row.taskId || row.retryOf)) return '定时任务不能关联交互清单或重试会话任务';
        const db = await load();
        // 不猜测编号。清单创建与派发可能同一步更新状态，pending 也需要明确选择。
        if (
            row.sessionId &&
            !row.taskId &&
            !row.independent &&
            !row.automation &&
            (await getTaskStore().list(row.sessionId)).some((t) => t.status !== 'completed')
        )
            return '存在未完成清单，请关联已有 taskId；确实无关的独立工作请传 independent:true';
        if (row.taskId) {
            if (!row.sessionId) return '需要会话才能关联任务';
            const tasks = await getTaskStore().list(row.sessionId);
            const task = tasks.find((t) => t.id === row.taskId);
            if (!task || task.status === 'completed')
                return '任务不存在或已经完成，请使用 TaskCreate 返回的有效 taskId，独立任务省略 taskId';
            if (task.blockedBy.some((id) => !tasks.some((t) => t.id === id && t.status === 'completed')))
                return '请先验收前置任务';
            const current = latestFor(db, row);
            if (current && ['queued', 'running', 'applying'].includes(current.state)) return '此任务正在执行';
        }
        if (row.retryOf) {
            const prev = db.history.find((r) => r.id === row.retryOf);
            if (
                !prev ||
                !sameTask(prev, row) ||
                prev.mode !== row.mode ||
                prev.templateId !== row.templateId ||
                !retryable(db, prev)
            )
                return '仅能重试当前失败版本，最多尝试三次';
            row.attempt = prev.attempt + 1;
        }
        if (row.taskId) {
            const old = db.history.find((r) => r.id === latestFor(db, row)?.id);
            if (old?.state === 'proposed') {
                old.state = 'canceled';
                old.error = '已由新委派替代';
                delete old.fingerprint;
            }
        }
        if (row.turnId && row.sessionId && !row.automation)
            (db.outstanding ??= []).push({ id: row.id, sessionId: row.sessionId, turnId: row.turnId });
        db.history.unshift(row);
        track(db, row);
        await save(db);
        active.set(row.id, controller);
        return undefined;
    });
}
export async function recordRun(row: DelegatedRun, fingerprint?: string) {
    const snapshot: RecordRow = { ...structuredClone(row), fingerprint };
    await queue.run(async () => {
        try {
            const db = await load();
            const i = db.history.findIndex((r) => r.id === snapshot.id);
            if (i < 0 || !active.has(row.id) || !pending(db.history[i])) return;
            if (snapshot.mode === 'propose' && snapshot.state === 'completed') throw Error('提案未经执行校验');
            db.history[i] = snapshot;
            track(db, snapshot);
            await save(db);
        } finally {
            if (!pending(snapshot)) active.delete(snapshot.id);
        }
    });
}

function transition(sessionId: string, input: ProposalEdit, state: AgentRun['state'], error?: string) {
    return queue.run(async () => {
        const db = await load();
        const row = db.history.find(
            (r) => r.id === input.proposal_id && r.sessionId === sessionId && r.mode === 'propose'
        );
        const expected = state === 'applying' || state === 'denied' ? 'proposed' : 'applying';
        if (
            !row ||
            row.state !== expected ||
            row.fingerprint !== proposalFingerprint(input) ||
            (row.taskId && latestFor(db, row)?.id !== row.id)
        )
            return false;
        row.state = state;
        row.error = error;
        if (state !== 'applying') {
            delete row.fingerprint;
            row.endedAt = Date.now();
            row.result = state === 'completed' ? '文件已写入并完成回读校验' : undefined;
        } else row.result = '正在应用文件修改';
        track(db, row);
        await save(db);
        if (state === 'applying') applying.add(row.id);
        return true;
    });
}

export function rejectProposal(sessionId: string, input: ProposalEdit) {
    return transition(sessionId, input, 'denied', '提案未获批准');
}
export function proposalHandler(sessionId: string): ApplyProposal {
    return async (input, execute) => {
        if (!input.proposal_id || !(await transition(sessionId, input, 'applying')))
            throw Error('提案已失效或修改内容不一致，请重新委派');
        try {
            let result;
            try {
                result = await execute();
            } catch (e) {
                const conflict = e instanceof ProposalConflict;
                await transition(
                    sessionId,
                    input,
                    conflict ? 'conflict' : 'failed',
                    conflict ? '文件已变化，请重新核对' : '修改未能完成，请检查文件'
                );
                throw e;
            }
            if (!(await transition(sessionId, input, 'completed')))
                throw Error('文件已更新，执行记录已失效，请重新核对');
            return result;
        } finally {
            applying.delete(input.proposal_id);
        }
    };
}

// 领取与验收、新委派共用写队列。只标记实际领取的版本，迟到的旧结果不为新任务背书。
export function collectRuns(ids: string[], invalidated: string[] = []) {
    return queue.run(async () => {
        const db = await load();
        // 作废仅解除未领取阻断，不能给旧成果补上验收资格。
        const revoked = new Set(invalidated);
        const claimed = new Set(ids);
        db.outstanding = db.outstanding?.filter((r) => !claimed.has(r.id));
        for (const row of db.history) if (claimed.has(row.id) && !pending(row)) row.collected = !revoked.has(row.id);
        for (const row of db.latest) {
            if (revoked.has(row.id) && !pending(row)) row.state = 'interrupted';
            else if (claimed.has(row.id) && !pending(row)) row.collected = true;
        }
        await save(db);
    });
}

export function goalEvidence(sessionId: string, turns: Set<string>, turnId: string) {
    return queue.run(async () => {
        const db = await load();
        const unclaimed = (db.outstanding ?? [])
            .filter((r) => r.sessionId === sessionId && turns.has(r.turnId))
            .map((r) => r.id);
        const reviews = new Map<string, { result: string; sources: string[] }>();
        for (const r of db.history) {
            if (
                r.sessionId === sessionId &&
                r.turnId === turnId &&
                reviewPassed(r) &&
                r.collected &&
                r.result &&
                r.evidence?.length
            )
                reviews.set(r.id, { result: r.result, sources: r.evidence });
        }
        return { unclaimed, reviews };
    });
}

// 关联任务的完成判定与新委派共用串行队列，避免检查后又插入尚未结束的子任务。
export function updatePlan(
    sessionId: string | undefined,
    patches: Array<TaskUpdateInput & { acceptance?: string; takeoverOf?: string }>
): Promise<TaskBatchResult> {
    return queue.run(async () => {
        const store = getTaskStore();
        const db =
            sessionId &&
            patches.some((p) => p.status === 'completed' || p.subject !== undefined || p.description !== undefined)
                ? await load()
                : undefined;
        const rejected: { taskId: string; message: string }[] = [];
        const accepted = new Map<Latest, string>();
        const valid = patches.filter((p) => {
            const latest = db?.latest.find((r) => r.sessionId === sessionId && r.taskId === p.taskId);
            // 分两次更新也不能把原委派目标改成失败说明后验收。
            if (latest && (p.subject !== undefined || p.description !== undefined)) {
                rejected.push({
                    taskId: p.taskId,
                    message: '已委派任务需保留原目标。未达标请保留待办，变更目标请新建任务。'
                });
                return false;
            }
            if (p.status !== 'completed') return true;
            if (
                latest?.mode !== 'review' &&
                db?.reviewRequired?.some((r) => r.sessionId === sessionId && r.taskId === p.taskId)
            ) {
                rejected.push({ taskId: p.taskId, message: '请先派发独立复核并领取结果' });
                return false;
            }
            // 接管只验收主会话补做的成果，原失败记录、复核要求与提案审批均不改变。
            if (p.takeoverOf) {
                if (
                    latest?.id !== p.takeoverOf ||
                    latest.mode !== 'task' ||
                    latest.state !== 'failed' ||
                    !latest.collected ||
                    !p.acceptance?.trim()
                ) {
                    rejected.push({
                        taskId: p.taskId,
                        message: '接管仅限已领取的最新失败 task，请填写对应 runId 和主会话补做的验收依据'
                    });
                    return false;
                }
                accepted.set(latest, '主会话接管 ' + latest.id + '：' + p.acceptance.trim());
                return true;
            }
            if (!latest) return true;
            if (latest.state === 'completed' && !latest.collected) {
                rejected.push({ taskId: p.taskId, message: '请先用 wait_agent 领取本次子任务结果再验收' });
                return false;
            }
            if (latest.mode === 'review' && latest.state === 'completed' && !latest.reviewPassed) {
                rejected.push({ taskId: p.taskId, message: '独立复核缺少原始证据或明确通过结论，请修正后重新复核' });
                return false;
            }
            if (latest.state !== 'completed' || !p.acceptance?.trim()) {
                rejected.push({
                    taskId: p.taskId,
                    message:
                        latest.state !== 'completed'
                            ? '子任务尚未成功，请重试或重新委派'
                            : '请核对成果后在 acceptance 填写验收依据；未完成时保留待办'
                });
                return false;
            }
            accepted.set(latest, p.acceptance);
            return true;
        });
        if (!valid.length)
            return { ok: false, message: rejected.map((r) => '#' + r.taskId + ' ' + r.message).join('；') };
        const result = await store.updateMany(sessionId, valid);
        if (!result.ok) return result;
        for (const [row, note] of accepted) {
            if (result.tasks.some((t) => t.id === row.taskId && t.status === 'completed')) row.acceptance = note;
        }
        if (db && accepted.size) {
            for (const r of db.history) {
                const current = r.taskId && !r.automation ? latestFor(db, r) : undefined;
                if (current?.id === r.id) r.acceptance = current.acceptance;
            }
            await save(db);
        }
        return { ...result, failed: [...rejected, ...result.failed] };
    });
}

// 仅显式恢复损坏文件，正常数据与权限错误都不能触发重置。
export function resetCorruptRuns() {
    return queue.run(async () => {
        if (active.size || applying.size) return false;
        try {
            await load();
            return false;
        } catch (err) {
            if (!(err instanceof SyntaxError)) throw err;
            await quarantineCorrupt(file());
            return true;
        }
    });
}
