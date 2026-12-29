import { randomUUID } from 'node:crypto';

import type { GoalView, GoalOptions, GoalRound, DeliveryDecision } from '@zhuixun/shared';

import { getAppSettings } from '@/config/settings-store';
import { createLogger } from '@/platform/logging/index';

import { GoalCheckpoints } from './checkpoints';
import { budgetReason } from './progress';

const MAX_ACTIVE_GOALS = 2;
const log = createLogger('GoalService');

/** 轮数硬上限：即使请求传入更大值也截断，防止无限自驱。 */
export const MAX_GOAL_ROUNDS = 50;

/** 自驱轮次回灌 prompt：带上轮次与原始目标，要求基于会话进展继续推进。 */
function buildGoalRoundPrompt(goal: GoalRecord): string {
    return [
        `<goal_round round="${goal.roundsStarted}" max="${goal.maxRounds}">`,
        '你正在自驱执行同一个目标。请基于当前会话已有的进展继续推进下一步，不要重复已经完成的工作。先核对已交付文件与任务状态，遇到失败请解释原因并调整方法。对发送、写入等可能已生效的操作，无法核实时先请求确认。',
        '请先核对目标和实际结果。全部达成后单独调用 submit_goal，status 选 done，summary 写明结果与验收依据。',
        '',
        `目标：${goal.goal}`,
        goal.note ? '执行预算提醒：' + goal.note : '',
        goal.criteria ? '验收标准：' + goal.criteria : '',
        goal.requireReview
            ? '交付前必须将成果交给新建的 mode=review 任务独立复核。给它 read 或 web 能力，要求实际读取已登记交付文件或原始网页并说明核对范围和依据，用 submit_review 提交结果，仅在全部达标时选 pass，有分歧先修正后再复审。'
            : '',
        goal.requireArtifact ? '请使用 register_artifact 登记实际交付文件。' : '',
        goal.instruction ? '用户最新补充：' + goal.instruction : '',
        goal.rounds.at(-1)?.issue ? '上轮检查未通过，请修正后再验收：' + goal.rounds.at(-1)?.issue : '',
        '遇到相同失败请调整计划、换用其他已授权的方法。需要用户介入时单独调用 submit_goal，status 选 wait，summary 说明阻塞原因。不要重复有副作用的操作。',
        '</goal_round>'
    ].join('\n');
}

/** 执行状态仅在进程内有效；未完成目标可在重启后手动续跑。 */
export type GoalRecord = GoalView;

/** 一轮结束事件（由装配点从 chat 的 session 事件翻译后注入）。 */
export interface GoalTurnEndEvent {
    sessionId: string;
    source: 'user' | 'job' | 'goal';
    outcome: 'completed' | 'failed' | 'aborted';
    goalDone?: boolean;
}

/**
 * Goal 服务依赖（全部由 bootstrap 注入，模块自身不 import chat，避免 chat↔goal 循环引用）。
 */
export interface GoalServiceDeps {
    hasPendingApproval?: (sessionId: string) => Promise<boolean>;
    /** 订阅会话空闲（SessionRuntime.onIdle）。 */
    onIdle: (fn: (sessionId: string) => void) => () => void;
    /** 订阅轮次结束事件。 */
    onTurnEnd: (fn: (event: GoalTurnEndEvent) => void) => () => void;
    isBusy: (sessionId: string) => boolean;
    /** 投递一轮自驱 prompt；queued 表示因 busy 没开轮（自驱不占用唤醒节流预算）。 */
    deliver: (
        sessionId: string,
        text: string,
        source: 'goal',
        opts?: { bypassThrottle?: boolean }
    ) => 'started' | 'queued';
    /** 广播状态给前端（SSE）。 */
    emit: (goal: GoalView) => void;
}

/**
 * 自驱循环（Goal）：
 * - armed 后，每当会话空闲就回灌一轮 `<goal_round>` prompt；
 * - 每轮结束后检查目标提交状态，达成或失败/触顶则 blocked；
 * - 唤醒节流由 SessionRuntime 统一处理（排队时回退本轮计数，等下一次空闲）。
 */
export class GoalService {
    // 当前轮和等待下一轮的会话分开管理。活跃记录保留原对象，迟到的结束事件不能结算新目标。
    // 失败轮可能没有报告，不能根据历史数组长度推断本轮的审批状态。
    private reports = new WeakMap<GoalRecord, GoalRound>();
    private active = new Map<string, GoalRecord>();
    private waiting = new Set<string>();
    private archive: GoalView[] = [];
    private goals = new Map<string, GoalRecord>();
    private unsubscribers: Array<() => void> = [];

    private readonly checkpoints?: GoalCheckpoints;
    constructor(
        private readonly deps: GoalServiceDeps,
        persist = false
    ) {
        if (persist) this.checkpoints = new GoalCheckpoints();
    }

    async start(): Promise<void> {
        if (this.unsubscribers.length > 0) return;
        if (this.checkpoints) {
            for (const entry of await this.checkpoints.load(MAX_GOAL_ROUNDS)) {
                if (entry.resolution) {
                    this.archive.push({ ...entry, status: 'blocked', canResume: false });
                    continue;
                }
                // 进程可能在会话已落盘但检查点尚未更新时退出，以原会话的审批状态对账。
                if (this.deps.hasPendingApproval) {
                    entry.awaitingApproval = await this.deps
                        .hasPendingApproval(entry.sessionId)
                        .catch(() => entry.awaitingApproval ?? false);
                }
                const reason = budgetReason({ ...entry, status: 'blocked' });
                const canResume = !reason && entry.roundsStarted < entry.maxRounds;
                this.goals.set(entry.sessionId, {
                    ...entry,
                    revision: entry.revision + 1,
                    status: 'blocked',
                    canResume: canResume && !entry.awaitingApproval,
                    note: entry.awaitingApproval
                        ? '请先处理会话中的待确认操作'
                        : canResume
                          ? '重启后请先核对进度'
                          : (reason ?? '已达最大轮数'),
                    ...(!canResume && !entry.awaitingApproval
                        ? { resolution: 'exhausted' as const, endedAt: Date.now() }
                        : {})
                });
            }
        }
        this.unsubscribers = [
            this.deps.onIdle((sessionId) => void this.advance(sessionId)),
            this.deps.onTurnEnd((event) => this.handleTurnEnd(event))
        ];
    }

    async dispose(): Promise<void> {
        for (const off of this.unsubscribers) off();
        this.unsubscribers = [];
        this.goals.clear();
        this.archive = [];
        this.active.clear();
        this.waiting.clear();
        await this.checkpoints?.flush();
    }

    /** 武装（重新武装会从第 0 轮开始）。maxRounds 缺省取应用设置，硬上限 50。 */
    arm(
        sessionId: string,
        goal: string,
        maxRounds?: number,
        options: GoalOptions = {},
        redelivery?: { deliveryGroup: string; instruction: string }
    ): GoalView {
        const text = goal.trim();
        if (!text) throw new Error('目标不能为空');
        const configured = getAppSettings().goalMaxRounds;
        const limit = Math.min(MAX_GOAL_ROUNDS, Math.max(1, Math.round(maxRounds ?? configured)));
        this.waiting.delete(sessionId);
        const previous = this.goals.get(sessionId);
        // 换目标只归档旧记录，不把旧任务的预算和审批传给新目标。
        if (previous && !previous.resolution) {
            previous.resolution = 'stopped';
            previous.canResume = false;
            previous.status = 'disarmed';
            previous.endedAt = Date.now();
            previous.note = '已由新目标替代';
        }
        if (previous) this.archive.unshift(previous);
        this.archive = this.archive.slice(0, 100);
        const record: GoalRecord = {
            ...options,
            ...redelivery,
            executionId: randomUUID(),
            revision: 0,
            createdAt: Date.now(),
            rounds: [],
            sessionId,
            goal: text,
            status: 'armed',
            roundsStarted: 0,
            maxRounds: limit,
            note: undefined
        };
        this.goals.set(sessionId, record);
        this.emit(record);
        log.info('GoalArmed', { sessionId, maxRounds: limit });
        // 当前已空闲则立刻开第一轮；忙则由本轮结束后的 idle 触发。
        if (!this.deps.isBusy(sessionId)) void this.advance(sessionId);
        return toGoalView(record);
    }

    /** 删除会话时移除目标，防止已开始的异步检查完成后继续唤醒。 */
    forget(sessionId?: string): void {
        // 迟到的 deferRound 只查 active，必须同时撤销该引用。
        if (sessionId === undefined) this.active.clear();
        else this.active.delete(sessionId);
        if (sessionId === undefined) this.waiting.clear();
        else this.waiting.delete(sessionId);
        this.archive = this.archive.filter((r) => sessionId !== undefined && r.sessionId !== sessionId);
        if (sessionId === undefined) this.goals.clear();
        else {
            const record = this.goals.get(sessionId);
            this.goals.delete(sessionId);
            // 回滚不切换会话，前端不会重新拉取目标。同步撤下旧目标，避免留下无效的继续按钮。
            if (record) this.publish({ ...toGoalView(record), status: 'disarmed', canResume: false });
        }
        this.saveProgress();
    }

    pause(sessionId: string) {
        const record = this.goals.get(sessionId);
        if (
            !record ||
            (record.status !== 'running' && record.status !== 'armed') ||
            record.roundsStarted >= record.maxRounds
        )
            return null;
        record.pausedByUser = true;
        this.block(record, '已暂停后续轮次', true);
        return toGoalView(record);
    }

    resume(sessionId: string) {
        const record = this.goals.get(sessionId);
        if (
            !record?.canResume ||
            record.status !== 'blocked' ||
            record.inFlight ||
            this.deps.isBusy(sessionId) ||
            record.roundsStarted >= record.maxRounds
        )
            return null;
        record.pausedByUser = undefined;
        record.status = 'armed';
        record.canResume = undefined;
        record.note = undefined;
        void this.advance(sessionId);
        return toGoalView(record);
    }

    disarm(sessionId: string): GoalView | null {
        const record = this.goals.get(sessionId);
        if (!record) return null;
        if (!record.resolution) {
            record.resolution = 'stopped';
            record.endedAt = Date.now();
            record.note = '已手动解除自驱';
        }
        this.waiting.delete(sessionId);
        record.awaitingApproval = undefined;
        record.status = 'disarmed';
        record.canResume = undefined;

        this.emit(record);
        log.info('GoalDisarmed', { sessionId, roundsStarted: record.roundsStarted });
        return toGoalView(record);
    }

    get(sessionId: string): GoalView | null {
        const record = this.goals.get(sessionId);
        return record ? toGoalView(record) : null;
    }

    list(): GoalView[] {
        return [...this.goals.values()].map(toGoalView);
    }

    history() {
        const all = [...this.list(), ...this.archive.map(toGoalView)];
        // 活跃任务不裁剪。已结束目标按结束时间保留最近 100 条。
        return [
            ...all.filter((r) => !r.resolution),
            ...all
                .filter((r) => r.resolution)
                .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
                .slice(0, 100)
        ];
    }
    /** 决定只接受一次。异步核验后再检查执行版本，防止多窗口重复启动补交。 */
    async decideDelivery(executionId: string, revision: number, decision: DeliveryDecision) {
        const record = [...this.goals.values(), ...this.archive].find((r) => r.executionId === executionId);
        if (
            !record ||
            record.revision !== revision ||
            record.decision ||
            record.inFlight ||
            record.awaitingApproval ||
            !record.resolution ||
            record.resolution === 'stopped'
        )
            return null;
        const { sessionId, goal, maxRounds, limits, criteria, requireReview, requireArtifact } = record;
        const current = this.goals.get(sessionId);
        const revise = decision.action === 'revise';
        // 同一会话仍在改写文件或回滚时，不允许在上一次读取的证据上签收。
        if (this.deps.isBusy(sessionId) || this.active.has(sessionId) || (current && !current.resolution)) return null;
        if (!revise && record.resolution !== 'completed') return null;
        record.decision = decision;
        record.revision = revision + 1;
        let result: GoalView;
        if (revise) {
            // 完整保留原执行，按用户确认的原额度启动新任务。旧文件授权不会传递。
            result = this.arm(
                sessionId,
                goal,
                maxRounds,
                { limits, criteria, requireReview, requireArtifact },
                {
                    deliveryGroup: record.deliveryGroup ?? executionId,
                    instruction: '请根据以下验收反馈修订上次交付，重新登记所有交付文件：\n' + decision.feedback
                }
            );
        } else {
            this.saveProgress();
            result = toGoalView(record);
        }
        if ((await this.checkpoints?.flush()) === false) {
            // 人工签收依赖持久化成功。失败时允许重试；重交任务另由 readyForRound 在调用模型前阻断。
            if (!revise && record.decision === decision) {
                delete record.decision;
                record.revision++;
                this.saveProgress();
            }
            throw new Error('验收状态无法保存，请刷新后核对');
        }
        if (!revise && record === this.goals.get(sessionId)) this.publish(toGoalView(record));
        return result;
    }

    amend(sessionId: string, executionId: string, instruction: string) {
        const r = this.goals.get(sessionId);
        if (!r || r.executionId !== executionId || r.resolution || r.roundsStarted >= r.maxRounds) return null;
        r.instruction = instruction;
        this.emit(r);
        return toGoalView(r);
    }
    // 只接受当前轮的报告，迟到的流不能覆盖后续目标。
    report(sessionId: string, executionId: string, round: GoalRound) {
        const r = this.active.get(sessionId);
        if (
            !r ||
            r.executionId !== executionId ||
            (r.resolution && r.resolution !== 'stopped') ||
            r.rounds.some((x) => x.turnId === round.turnId)
        )
            return;
        this.reports.set(r, round);
        r.rounds = [...r.rounds, round];
        // 停止后续轮次不取消已经发出的请求。保留在途轮次的成本与交付摘要，不重新启动。
        if (r.resolution === 'stopped') r.endedAt = round.endedAt;
    }

    deferRound(id: string, executionId: string, pending: boolean) {
        const r = this.active.get(id);
        if (!r || r.executionId !== executionId || r.resolution) return;
        // 尚未调用模型，没有消费本轮，不能因审批或会话缺失而耗尽轮数。
        r.roundsStarted--;
        if (pending) this.waitForApproval(r);
        else this.block(r, '原会话已失效');
    }
    private waitForApproval(r: GoalRecord) {
        r.awaitingApproval = true;
        r.pausedByUser = undefined;
        r.canResume = false;
        r.status = 'blocked';
        r.note = '请先处理会话中的待确认操作';
        this.emit(r);
    }
    approvalResolved(id: string) {
        const r = this.goals.get(id);
        if (!r?.awaitingApproval || r.resolution) return;
        r.awaitingApproval = undefined;
        const reason = budgetReason(r);
        this.block(
            r,
            reason ??
                (r.roundsStarted >= r.maxRounds
                    ? '审批已处理，已达最大轮数，请核对交付结果'
                    : '审批已处理，核对进度后可继续'),
            !reason
        );
    }

    private handleTurnEnd(event: GoalTurnEndEvent): void {
        if (event.source !== 'goal') return;
        const record = this.active.get(event.sessionId);
        if (!record) return;
        this.active.delete(event.sessionId);
        record.inFlight = false;
        // 在本轮结算之后、下一次 idle 之前优先给其他会话让出执行槽。
        queueMicrotask(() => this.drain());
        if (this.goals.get(event.sessionId) !== record) {
            this.saveProgress();
            return;
        }
        if (record.resolution) {
            this.emit(record);
            return;
        }
        if (record.status === 'armed') return;
        if (record.awaitingApproval) {
            this.emit(record);
            return;
        }
        const last = this.reports.get(record);
        if (last?.pendingApproval) {
            this.waitForApproval(record);
            return;
        }
        const issue = last?.issue;
        const reason = budgetReason(record);
        if (!issue && event.goalDone && event.outcome === 'completed') {
            this.block(record, '目标已完成', false, true);
            return;
        }
        if (reason) {
            this.block(record, reason);
            return;
        }
        if (
            issue &&
            (last?.needsInput || record.rounds.at(-2)?.issue === issue || record.roundsStarted >= record.maxRounds)
        ) {
            this.block(record, issue, true);
            return;
        }
        // 暂停只阻止下一轮。当前轮已完成目标时，不再显示可继续按钮。
        if (record.status !== 'running') {
            this.emit(record);
            return;
        }
        // turn-end 先于 idle。直接使用本轮结果，避免延迟回读误取上一轮，续跑只由 idle 触发。
        if (event.outcome !== 'completed')
            this.block(record, event.outcome === 'aborted' ? '本轮被中断' : '本轮执行失败', true);
        else this.saveProgress();
    }

    private block(record: GoalRecord, note: string, resumable = false, completed = false): void {
        this.waiting.delete(record.sessionId);
        record.canResume = resumable && record.roundsStarted < record.maxRounds;
        if (!resumable || (record.status !== 'running' && record.status !== 'armed')) record.pausedByUser = undefined;
        if (!record.canResume) {
            record.endedAt = Date.now();
            record.resolution = completed ? 'completed' : 'exhausted';
        }
        record.status = 'blocked';
        record.note = note;
        this.emit(record);
        log.info('GoalBlocked', { sessionId: record.sessionId, note, roundsStarted: record.roundsStarted });
    }

    private drain() {
        for (const id of this.waiting) {
            if (this.active.size >= MAX_ACTIVE_GOALS) break;
            this.waiting.delete(id);
            this.advance(id);
        }
    }

    // 后台在调用模型之前等待本轮检查点。保存失败时保留剩余轮数，等待用户修复存储。
    async readyForRound(id: string, executionId: string) {
        const record = this.active.get(id);
        if (!record || record.executionId !== executionId) return false;
        const saved = await this.checkpoints?.flush();
        if (this.goals.get(id) !== record || record.resolution) return false;
        if (saved === false) {
            record.roundsStarted--;
            this.block(record, '进度保存失败，请检查存储后继续', true);
            return false;
        }
        return true;
    }

    private advance(sessionId: string): void {
        const record = this.goals.get(sessionId);
        if (!record) return;
        if (record.status !== 'armed' && record.status !== 'running') return;

        if (this.active.has(sessionId) || this.deps.isBusy(sessionId)) return;
        const reason = budgetReason(record);
        if (reason) {
            this.block(record, reason);
            return;
        }
        if (record.roundsStarted >= record.maxRounds) {
            this.block(record, `已达最大轮数 ${record.maxRounds}`);
            return;
        }
        if (this.active.size >= MAX_ACTIVE_GOALS) {
            if (!this.waiting.has(sessionId)) {
                this.waiting.add(sessionId);
                record.status = 'armed';
                record.note = '排队中，等待其他自主任务释放执行名额';
                this.emit(record);
            }
            return;
        }
        this.waiting.delete(sessionId);
        this.reports.delete(record);
        this.active.set(sessionId, record);
        record.inFlight = true;
        const warning = budgetReason(record, 0.8);
        record.roundsStarted += 1;
        record.status = 'running';
        record.lastRoundAt = Date.now();
        record.note = warning;
        this.emit(record);

        const text = buildGoalRoundPrompt(record);
        // 自驱有自己的 maxRounds 熔断，不走 SessionRuntime 的「连续唤醒」预算，否则 3 轮就被掐断。
        let result;
        try {
            result = this.deps.deliver(sessionId, text, 'goal', { bypassThrottle: true });
        } catch {
            this.active.delete(sessionId);
            record.inFlight = false;
            record.roundsStarted--;
            this.block(record, '无法启动本轮，请检查服务状态', true);
            return;
        }
        if (result === 'queued') {
            this.active.delete(sessionId);
            record.inFlight = false;
            // 没真正开轮：回退计数，等唤醒预算/忙闲恢复后的下一次 idle 再试。
            record.roundsStarted = Math.max(0, record.roundsStarted - 1);
            record.status = 'armed';
            record.note = '唤醒节流中，等待下一次空闲';
            this.emit(record);
            log.info('GoalRoundDeferred', { sessionId, roundsStarted: record.roundsStarted });
        }
    }

    private publish(view: GoalView) {
        try {
            this.deps.emit(view);
        } catch (err) {
            log.warn('目标广播失败', { err });
        }
    }
    private saveProgress() {
        try {
            this.checkpoints?.save(this.history());
        } catch (err) {
            log.error('目标检查点异常', { err });
        }
    }
    private emit(record: GoalRecord): void {
        record.revision++;
        this.saveProgress();
        this.publish(toGoalView(record));
    }
}

function toGoalView(record: GoalRecord): GoalView {
    return structuredClone(record);
}
