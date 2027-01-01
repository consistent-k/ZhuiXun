import fs from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';

import type {
    ExecutionUsage,
    AutomationSchedule,
    AutomationCreateRequest,
    AutomationRunOutcome,
    AutomationRunView,
    AutomationUpdateRequest,
    AutomationView
} from '@zhuixun/shared';
import { z } from 'zod';

import { SerialQueue, writeJsonAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { quarantineCorrupt } from '@/platform/fs/quarantine';
import { checkedSequence } from '@/platform/fs/sequence';
import { createLogger } from '@/platform/logging/index';

import { computeNextRunAt, isOneShot, validateSchedule } from './cron';

// 比较口径与 cron.ts 一致。表单回传的星期顺序、空白和可选字段不能清除退避。
// 只归一化比较副本，保持已存日程和输入校验不变。
function comparableSchedule(schedule: AutomationSchedule) {
    switch (schedule.kind) {
        case 'weekly':
        case 'daily': {
            const time = schedule.time.trim().padStart(5, '0');
            return {
                kind: schedule.kind,
                time,
                timeZone: schedule.timeZone,
                weekdays: schedule.kind === 'weekly' ? [...new Set(schedule.weekdays)].sort((a, b) => a - b) : undefined
            };
        }
        case 'cron':
            return {
                kind: schedule.kind,
                expression: schedule.expression.trim().split(/\s+/),
                timeZone: schedule.timeZone
            };
        default:
            return schedule;
    }
}

const log = createLogger('Automation');
// 新版本文件不能由旧客户端当作损坏数据重置，也无需按瞬时 I/O 错误重试。
export class UnsupportedAutomationVersion extends Error {}
// recoverInterrupted 会写回每条任务，必须先校验所有记录。读取旧任务时不按今天重新校验过期日期。
const localZone = { timeZone: z.string().optional() };
const reminderMode = z.enum(['off', 'both', 'system', 'chat']);
const records = z.array(
    z.object({
        title: z.string(),
        prompt: z.string(),
        reminder: reminderMode.optional(),
        enabled: z.boolean(),
        sessionId: z.string().optional(),
        lifecycleStatus: z.enum(['active', 'completed', 'failed', 'paused']),
        dispatchStatus: z.enum(['idle', 'claimed', 'running', 'failed']),
        dispatchAttempts: z.number().int().nonnegative(),
        createdAt: z.number(),
        updatedAt: z.number(),
        nextRunAt: z.number().optional(),
        retryAt: z.number().optional(),
        recentRuns: z.array(
            z.object({
                runId: z.string(),
                scheduledAt: z.number(),
                outcome: z.enum(['running', 'succeeded', 'failed', 'stopped'])
            })
        ),
        schedule: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('after'), afterSeconds: z.number().positive() }),
            z.object({ kind: z.literal('at'), at: z.number().positive() }),
            z.object({ kind: z.literal('every'), everySeconds: z.number().positive() }),
            z.object({ kind: z.literal('daily'), time: z.string(), ...localZone }),
            z.object({
                kind: z.literal('weekly'),
                time: z.string(),
                weekdays: z.array(z.number().int().min(0).max(6)),
                ...localZone
            }),
            z.object({ kind: z.literal('cron'), expression: z.string(), ...localZone })
        ])
    })
);

/** 序列化版本，便于后续演进文件结构。 */
const CURRENT_VERSION = 1;
/** 创建上限（§11 决策：对齐 ZCode 的 20 条）。 */
export const AUTOMATION_CREATE_LIMIT = 20;
/** 每任务保留的近期运行台账条数（有界，避免 index.json 无限膨胀）。 */
const MAX_RECENT_RUNS = 50;
/** 失败重试上限；超过后周期任务跳到下次计划、一次性任务判 failed。 */
const MAX_ATTEMPTS = 5;
/** 失败退避基数与上限。 */
const RETRY_BASE_MS = 60_000;
const RETRY_CAP_MS = 60 * 60_000;
/** 错过触发窗口（misfire）宽限：超过则一次性丢弃、周期跳过（§11 决策，固定值不暴露配置）。 */
export const MISFIRE_GRACE_MS = 5 * 60_000;

/** 单次运行台账（domain）。 */
export interface AutomationRunRecord {
    runId: string;
    scheduledAt: number;
    startedAt?: number;
    endedAt?: number;
    outcome: AutomationRunOutcome;
    delivery?: AutomationRunView['delivery'];
    conversationId?: string;
    error?: string;
    steps?: number;
    usage?: ExecutionUsage;
}

/**
 * 任务 domain 记录（后端内部，含调度细节）。对外经 toView 脱敏成 AutomationView，
 * dispatchAttempts / retryAt / recentRuns 等刻意不进 shared 契约。
 */
export interface AutomationRecord {
    id: string;
    title: string;
    prompt: string;
    reminder?: AutomationView['reminder'];
    schedule: AutomationView['schedule'];
    sessionId?: string;
    enabled: boolean;
    lifecycleStatus: AutomationView['lifecycleStatus'];
    dispatchStatus: AutomationView['dispatchStatus'];
    nextRunAt?: number;
    lastRunAt?: number;
    lastError?: string;
    dispatchAttempts: number;
    retryAt?: number;
    createdAt: number;
    updatedAt: number;
    recentRuns: AutomationRunRecord[];
}

/** 单次结算入参。 */
export interface AutomationSettleInput {
    retryable?: boolean;
    outcome: AutomationRunOutcome;
    delivery?: AutomationRunView['delivery'];
    conversationId?: string;
    error?: string;
    steps?: number;
    usage?: ExecutionUsage;
}

interface AutomationFileData {
    version: number;
    seq: number;
    automations: AutomationRecord[];
}

// 正文可能包含翻译、引用或代码示例。这里只校验任务字段，执行能力由无人值守工具集和权限策略限制。
export function validateAutomationContent({
    title,
    prompt,
    reminder
}: Pick<AutomationView, 'title' | 'prompt' | 'reminder'>) {
    if (!title || !prompt) throw new Error('任务标题和内容不能为空');
    if (reminder !== undefined && !reminderMode.safeParse(reminder).success) throw new Error('提醒方式无效');
    if (reminder && reminder !== 'off' && (title.length > 256 || prompt.length > 4096))
        throw new Error('提醒标题最多 256 字，正文最多 4096 字');
}

/** domain → 前端视图。 */
export function toView(r: AutomationRecord): AutomationView {
    return {
        id: r.id,
        title: r.title,
        prompt: r.prompt,
        reminder: r.reminder,
        schedule: structuredClone(r.schedule),
        enabled: r.enabled,
        lifecycleStatus: r.lifecycleStatus,
        dispatchStatus: r.dispatchStatus,
        sessionId: r.sessionId,
        nextRunAt: r.nextRunAt,
        lastRunAt: r.lastRunAt,
        lastError: r.lastError,
        lastDelivery: r.recentRuns[0]?.delivery,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt
    };
}

/** 运行记录 → 前端视图。 */
export function toRunView(automationId: string, run: AutomationRunRecord): AutomationRunView {
    return {
        runId: run.runId,
        automationId,
        scheduledAt: run.scheduledAt,
        startedAt: run.startedAt,
        endedAt: run.endedAt,
        outcome: run.outcome,
        delivery: run.delivery,
        conversationId: run.conversationId,
        error: run.error,
        usage: run.usage,
        steps: run.steps
    };
}

/**
 * 自动化任务仓储：全部定义 + 近期台账落单文件 `~/.zhuixun/automations/index.json`（跨会话）。
 * 写操作走串行队列 + 原子写（临时文件 rename），范式对齐 modules/tasks 的 TaskStore。
 */
export class AutomationStore {
    private readonly file: string;
    private cache: AutomationFileData | null = null;
    private readonly queue = new SerialQueue();

    constructor(file = paths.automationsFile()) {
        this.file = file;
    }

    private empty(): AutomationFileData {
        return { version: CURRENT_VERSION, seq: 0, automations: [] };
    }

    private async readDisk(): Promise<AutomationFileData> {
        let raw: string;
        try {
            raw = await fs.readFile(this.file, 'utf8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return this.empty();
            throw error;
        }
        const parsed = JSON.parse(raw) as AutomationFileData;
        if (typeof parsed?.version === 'number' && parsed.version > CURRENT_VERSION)
            throw new UnsupportedAutomationVersion('自动化清单版本过高，请升级应用');
        if (!records.safeParse(parsed?.automations).success) throw new SyntaxError('自动化记录损坏，已保留原文件');
        let seq: number;
        try {
            seq = checkedSequence(parsed.automations, parsed.seq, parsed.version);
        } catch (error) {
            throw new SyntaxError('自动化清单编号或版本异常，已保留原文件', { cause: error });
        }
        // 历史 timeZone 一直未参与计算。仅迁移磁盘记录，新提交仍按本机时区校验。
        for (const row of parsed.automations) if ('timeZone' in row.schedule) delete row.schedule.timeZone;
        return { version: CURRENT_VERSION, seq, automations: parsed.automations };
    }

    private async load(): Promise<AutomationFileData> {
        if (this.cache) return this.cache;
        const data = await this.readDisk();
        return (this.cache ??= data);
    }

    /** 仅显式隔离已确认损坏的清单，权限、版本和其他读取错误均保留原文件。 */
    resetCorrupt() {
        return this.queue.run(async () => {
            this.cache = null;
            try {
                this.cache = await this.readDisk();
                return false;
            } catch (error) {
                if (!(error instanceof SyntaxError)) throw error;
                await quarantineCorrupt(this.file);
                this.cache = this.empty();
                return true;
            }
        });
    }

    /** 串行化「读-改-写」：深拷贝草稿，持久化成功后才提交缓存，避免写盘失败留脏缓存。 */
    private enqueue<T>(fn: (data: AutomationFileData) => T): Promise<T> {
        return this.queue.run(async () => {
            // 上次读取后磁盘文件可能已损坏。写队列内重新校验，解析出的独立对象直接作为草稿。
            const draft = await this.readDisk().catch((error) => {
                this.cache = null;
                throw error;
            });
            // 事务结果与即将发布的缓存分离，避免嵌套规则/台账绕过仓储被修改。
            const result = structuredClone(fn(draft));
            await writeJsonAtomic(this.file, draft);
            this.cache = draft;
            return result;
        });
    }

    /** 读取全部任务快照。 */
    async list(): Promise<AutomationRecord[]> {
        const data = await this.load();
        return structuredClone(data.automations);
    }

    async get(id: string): Promise<AutomationRecord | null> {
        const data = await this.load();
        const found = data.automations.find((a) => a.id === id);
        return found ? structuredClone(found) : null;
    }

    /** 创建任务：校验规则、校验上限、算 nextRunAt。 */
    async create(input: AutomationCreateRequest): Promise<AutomationRecord> {
        // 入队前捕获输入，调用方后续修改不能改变已校验的调度规则。
        input = structuredClone(input);
        validateSchedule(input.schedule);
        const title = input.title?.trim();
        const prompt = input.prompt?.trim();
        if (!title) throw new Error('标题不能为空');
        if (!prompt) throw new Error('任务指令（prompt）不能为空');
        return this.enqueue((data) => {
            if (data.automations.length >= AUTOMATION_CREATE_LIMIT) {
                throw new Error(`自动化任务数量已达上限 ${AUTOMATION_CREATE_LIMIT} 条，请先删除无用任务`);
            }
            const now = Date.now();
            data.seq += 1;
            const enabled = input.enabled ?? true;
            const record: AutomationRecord = {
                id: String(data.seq),
                title,
                prompt,
                reminder: input.reminder,
                schedule: input.schedule,
                sessionId: input.sessionId,
                enabled,
                lifecycleStatus: enabled ? 'active' : 'paused',
                dispatchStatus: 'idle',
                nextRunAt: enabled ? computeNextRunAt(input.schedule, now) : undefined,
                dispatchAttempts: 0,
                createdAt: now,
                updatedAt: now,
                recentRuns: []
            };
            validateAutomationContent(record);
            data.automations.push(record);
            log.info('AutomationCreate', { id: record.id, kind: input.schedule.kind, nextRunAt: record.nextRunAt });
            return record;
        });
    }

    /** 编辑任务：schedule 变更或重新启用时重算 nextRunAt。 */
    async update(id: string, patch: AutomationUpdateRequest): Promise<AutomationRecord> {
        patch = structuredClone(patch);
        if (patch.schedule) validateSchedule(patch.schedule);
        return this.enqueue((data) => {
            const r = data.automations.find((a) => a.id === id);
            if (!r) throw new Error(`任务 ${id} 不存在`);
            const now = Date.now();
            if (patch.title !== undefined) r.title = patch.title.trim();
            if (patch.prompt !== undefined) r.prompt = patch.prompt.trim();
            if (patch.reminder !== undefined) r.reminder = patch.reminder;
            validateAutomationContent(r);
            // 全量表单可能原样回传 schedule 和 enabled，内容编辑不得复活终态或清除退避。
            const reschedule =
                (patch.schedule !== undefined &&
                    !isDeepStrictEqual(comparableSchedule(patch.schedule), comparableSchedule(r.schedule))) ||
                (patch.enabled !== undefined && patch.enabled !== r.enabled);
            if (reschedule) {
                if (patch.schedule) r.schedule = patch.schedule;
                if (patch.enabled && !patch.schedule) validateSchedule(r.schedule);
                r.enabled = patch.enabled ?? r.enabled;
                r.lifecycleStatus = r.enabled ? 'active' : 'paused';
                r.dispatchAttempts = 0;
                r.retryAt = undefined;
                r.nextRunAt = r.enabled ? computeNextRunAt(r.schedule, now) : undefined;
            }
            r.updatedAt = now;
            log.info('AutomationUpdate', { id, enabled: r.enabled, nextRunAt: r.nextRunAt });
            return r;
        });
    }

    /** 启停：启用时重算 nextRunAt 并回到 active，停用时置 paused 并清 nextRunAt。 */
    async setEnabled(id: string, enabled: boolean): Promise<AutomationRecord> {
        return this.enqueue((data) => {
            const r = data.automations.find((a) => a.id === id);
            if (!r) throw new Error(`任务 ${id} 不存在`);
            const now = Date.now();
            if (r.enabled === enabled) return r;
            if (enabled) validateSchedule(r.schedule);
            r.enabled = enabled;
            r.lifecycleStatus = enabled ? 'active' : 'paused';
            r.dispatchAttempts = 0;
            r.retryAt = undefined;
            r.nextRunAt = enabled ? computeNextRunAt(r.schedule, now) : undefined;
            r.updatedAt = now;
            return r;
        });
    }

    async delete(id: string): Promise<void> {
        await this.enqueue((data) => {
            data.automations = data.automations.filter((a) => a.id !== id);
        });
    }

    /** 可被调度的任务：启用、active、空闲，且到了 nextRunAt 或退避 retryAt。 */
    async findDue(now: number): Promise<AutomationRecord[]> {
        const data = await this.load();
        return data.automations
            .filter(
                (a) =>
                    a.enabled &&
                    a.lifecycleStatus === 'active' &&
                    a.dispatchStatus === 'idle' &&
                    ((a.retryAt !== undefined && a.retryAt <= now) ||
                        (a.retryAt === undefined && a.nextRunAt !== undefined && a.nextRunAt <= now))
            )
            .map((a) => structuredClone(a));
    }

    /** 最近一次应唤醒的时间（取所有可调度任务的 min(retryAt ?? nextRunAt)）；无则 undefined。 */
    async earliestWake(): Promise<number | undefined> {
        const data = await this.load();
        let min: number | undefined;
        for (const a of data.automations) {
            if (!a.enabled || a.lifecycleStatus !== 'active' || a.dispatchStatus !== 'idle') continue;
            const at = a.retryAt ?? a.nextRunAt;
            if (at === undefined) continue;
            if (min === undefined || at < min) min = at;
        }
        return min;
    }

    /** 认领：置 claimed 并落一条 running 台账（single-flight 的持久化侧标记）。 */
    async claim(id: string, runId: string, scheduledAt: number): Promise<AutomationRecord | null> {
        return this.enqueue((data) => {
            const r = data.automations.find((a) => a.id === id);
            // 扫描与入队之间可能暂停或改期，在同一写队列内复核触发点。
            if (
                !r ||
                !r.enabled ||
                r.lifecycleStatus !== 'active' ||
                r.dispatchStatus !== 'idle' ||
                (r.retryAt ?? r.nextRunAt) !== scheduledAt
            )
                return null;
            const now = Date.now();
            r.dispatchStatus = 'claimed';
            r.updatedAt = now;
            r.recentRuns.unshift({ runId, scheduledAt, startedAt: now, outcome: 'running' });
            if (r.recentRuns.length > MAX_RECENT_RUNS) r.recentRuns.length = MAX_RECENT_RUNS;
            return r;
        });
    }

    /** 停机只撤销尚未派发的本次认领，保留原定时间，不消耗重试次数。 */
    async releaseClaim(id: string, runId: string): Promise<void> {
        await this.enqueue((data) => {
            const record = data.automations.find((item) => item.id === id);
            if (
                !record ||
                !['claimed', 'running'].includes(record.dispatchStatus) ||
                record.recentRuns[0]?.runId !== runId
            )
                return;
            record.recentRuns.shift();
            record.dispatchStatus = 'idle';
            record.updatedAt = Date.now();
        });
    }

    /** 标记开始执行（claimed → running）。 */
    async markRunning(id: string, runId: string): Promise<boolean> {
        return this.enqueue((data) => {
            const r = data.automations.find((a) => a.id === id);
            // 认领与实际派发之间可能发生停用、改期或恢复。只操作仍属于本次的占用。
            const run = r?.recentRuns[0];
            if (!r || r.dispatchStatus !== 'claimed' || !run || run.runId !== runId) return false;
            if (
                !r.enabled ||
                r.lifecycleStatus !== 'active' ||
                run.outcome !== 'running' ||
                (r.retryAt ?? r.nextRunAt) !== run.scheduledAt
            ) {
                r.dispatchStatus = 'idle';
                run.outcome = 'stopped';
                run.endedAt = Date.now();
                return false;
            }
            r.dispatchStatus = 'running';
            r.updatedAt = Date.now();
            return true;
        });
    }

    /** 结算一次运行：更新台账 + 推进生命周期/下次时间/退避。 */
    async settle(id: string, runId: string, result: AutomationSettleInput): Promise<AutomationRecord | null> {
        result = structuredClone(result);
        return this.enqueue((data) => {
            const r = data.automations.find((a) => a.id === id);
            if (!r) return null;
            const now = Date.now();
            const run = r.recentRuns.find((x) => x.runId === runId);
            // 重复结算或过期运行不能释放新一轮的占用。
            if (!run || run.outcome !== 'running') return r;
            run.outcome = result.outcome;
            run.delivery = result.delivery;
            run.endedAt = now;
            run.conversationId = result.conversationId;
            run.error = result.error;
            run.steps = result.steps;
            run.usage = result.usage;
            r.lastRunAt = now;
            r.dispatchStatus = 'idle';
            // 已开始的执行允许收尾，但不可覆盖执行期间用户提交的暂停或新计划。
            r.updatedAt = now;
            if (!r.enabled || (r.retryAt ?? r.nextRunAt) !== run.scheduledAt) {
                r.lastError = result.outcome === 'succeeded' ? undefined : (result.error ?? '执行失败');
                return r;
            }
            const oneShot = isOneShot(r.schedule.kind);

            if (result.outcome === 'succeeded') {
                r.dispatchAttempts = 0;
                r.retryAt = undefined;
                r.lastError = undefined;
                if (oneShot) {
                    r.lifecycleStatus = 'completed';
                    r.nextRunAt = undefined;
                } else {
                    r.nextRunAt = computeNextRunAt(r.schedule, now);
                    if (r.nextRunAt === undefined) r.lifecycleStatus = 'completed';
                }
            } else {
                r.lastError = result.error ?? '执行失败';
                r.dispatchAttempts += 1;
                if (result.retryable !== false && r.dispatchAttempts < MAX_ATTEMPTS) {
                    // 退避重试：指数退避封顶，lifecycle 仍 active。
                    const backoff = Math.min(RETRY_BASE_MS * 2 ** (r.dispatchAttempts - 1), RETRY_CAP_MS);
                    r.retryAt = now + backoff;
                } else if (oneShot) {
                    r.lifecycleStatus = 'failed';
                    r.nextRunAt = undefined;
                    r.retryAt = undefined;
                } else {
                    // 周期任务：放弃本次，跳到下一次计划，重置重试计数。
                    r.dispatchAttempts = 0;
                    r.retryAt = undefined;
                    r.nextRunAt = computeNextRunAt(r.schedule, now);
                }
            }
            r.updatedAt = now;
            return r;
        });
    }

    /**
     * 错过触发窗口（misfire）处理（§11 决策：固定 5min 宽限）：一次性任务超宽限直接判终态丢弃，
     * 周期任务跳到下一次计划、不补跑。记一条 stopped 台账供回溯。返回更新后的记录（无则 null）。
     */
    async skipMisfire(id: string, expectedAt?: number): Promise<AutomationRecord | null> {
        return this.enqueue((data) => {
            const r = data.automations.find((a) => a.id === id);
            if (
                !r ||
                !r.enabled ||
                r.lifecycleStatus !== 'active' ||
                r.dispatchStatus !== 'idle' ||
                r.retryAt !== undefined ||
                (expectedAt !== undefined && r.nextRunAt !== expectedAt)
            )
                return null;
            const now = Date.now();
            const scheduledAt = r.nextRunAt ?? now;
            r.recentRuns.unshift({
                runId: `${id}:${scheduledAt}`,
                scheduledAt,
                startedAt: now,
                endedAt: now,
                outcome: 'stopped',
                error: '错过触发窗口（misfire），已跳过'
            });
            if (r.recentRuns.length > MAX_RECENT_RUNS) r.recentRuns.length = MAX_RECENT_RUNS;
            if (isOneShot(r.schedule.kind)) {
                r.lifecycleStatus = 'completed';
                r.nextRunAt = undefined;
            } else {
                r.nextRunAt = computeNextRunAt(r.schedule, now);
            }
            r.dispatchStatus = 'idle';
            r.updatedAt = now;
            return r;
        });
    }

    /** 立即运行：把 nextRunAt 拉到现在、清退避，交给下一轮 drive 认领。 */
    async requestRunNow(id: string): Promise<AutomationRecord> {
        return this.enqueue((data) => {
            const r = data.automations.find((a) => a.id === id);
            if (!r) throw new Error(`任务 ${id} 不存在`);
            if (!r.enabled) throw new Error('任务已停用，无法立即运行');
            // 正在运行时覆盖 nextRunAt 会让返回的运行编号与实际派发脱节。
            if (r.dispatchStatus !== 'idle') throw new Error('任务正在运行，请等待本次结束');
            r.nextRunAt = Date.now();
            r.retryAt = undefined;
            r.lifecycleStatus = 'active';
            r.updatedAt = Date.now();
            return r;
        });
    }

    /** 认领后尚未派发可撤销。已开始的任务可能已产生外部副作用，崩溃后不能重放。 */
    async recoverInterrupted(): Promise<void> {
        await this.enqueue((data) => {
            const now = Date.now();
            for (const r of data.automations) {
                if (r.dispatchStatus !== 'claimed' && r.dispatchStatus !== 'running') continue;
                const dispatched = r.dispatchStatus === 'running';
                r.dispatchStatus = 'idle';
                r.updatedAt = now;
                const run = r.recentRuns.find((x) => x.outcome === 'running');
                if (!dispatched) {
                    if (run) r.recentRuns.splice(r.recentRuns.indexOf(run), 1);
                    continue;
                }
                const error = '执行中断，结果未知，未自动重试。请核实后再决定是否补跑。';
                if (run) {
                    run.outcome = 'stopped';
                    run.endedAt = now;
                    run.error = error;
                }
                // 执行期间的暂停或改期属于新计划，不应由旧轮次推进。
                if (!r.enabled || (run && (r.retryAt ?? r.nextRunAt) !== run.scheduledAt)) continue;
                r.lastError = error;
                r.dispatchAttempts = 0;
                r.retryAt = undefined;
                r.nextRunAt = undefined;
                if (!isOneShot(r.schedule.kind)) {
                    // 手改损坏的周期规则不能阻止整批在途任务恢复。
                    try {
                        validateSchedule(r.schedule);
                        r.nextRunAt = computeNextRunAt(r.schedule, now);
                    } catch {
                        r.lastError = error + ' 调度规则无效，请重新设置。';
                    }
                }
                if (r.nextRunAt === undefined) r.lifecycleStatus = 'failed';
            }
        });
    }

    /** 近期运行台账（最新在前）。 */
    async listRuns(id: string): Promise<AutomationRunRecord[]> {
        const r = await this.get(id);
        return r?.recentRuns ?? [];
    }
}

let store: AutomationStore | null = null;

export function createAutomationStore(file: string = paths.automationsFile()): AutomationStore {
    return new AutomationStore(file);
}

export function getAutomationStore(): AutomationStore {
    if (!store) store = createAutomationStore();
    return store;
}
