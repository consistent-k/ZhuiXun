import dayjs from 'dayjs';

import { createLogger } from '@/platform/logging/index';

import { recordAutomationAudit } from './audit';
import { dispatchAutomation, type AutomationDispatchDeps } from './dispatch';
import { automationEvents } from './events';
import { UnsupportedAutomationVersion, MISFIRE_GRACE_MS, type AutomationRecord, type AutomationStore } from './store';

function publish(event: Parameters<typeof automationEvents.emit>[0]) {
    try {
        automationEvents.emit(event);
    } catch (err) {
        log.warn('调度广播失败', { err });
    }
}
function audit(entry: Parameters<typeof recordAutomationAudit>[0]) {
    try {
        recordAutomationAudit(entry);
    } catch (err) {
        log.warn('调度审计失败', { err });
    }
}
const log = createLogger('AutomationScheduler');

/** setTimeout 延迟上限（约 24.8 天），超出则到点再重排，避免 32 位溢出立即触发。 */
const MAX_TIMER_DELAY_MS = 2_147_483_647;
/** 同一时刻并发执行的任务数上限（单用户桌面，保守封顶）。 */
const MAX_CONCURRENT = 3;

/** 常驻调度器：进程内单 timer，到点认领到期任务并派发执行。 */
export interface AutomationScheduler {
    /** 启动：恢复残留在途任务 + 订阅定义变更 + 排下一次 timer。 */
    start(): Promise<void>;
    /** 停机：停 timer、退订、中止派发并等待全部执行结算。 */
    dispose(): Promise<void>;
    /** 定义变更后请求重排 timer（供 service 在 CRUD 后调用，或经 'changed' 事件触发）。 */
    requestReschedule(): void;
}

/**
 * 创建调度器。采用 deepseek-harness ScheduleRuntime 范式：全程最多一个 setTimeout 指向最近到期任务，
 * 而非轮询。到期 drive() 扫描 → single-flight 认领（store.claim）→ 后台 execute → 结算 → 重排。
 */
export function createScheduler(store: AutomationStore, dispatchDeps: AutomationDispatchDeps): AutomationScheduler {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unsubscribe: (() => void) | null = null;
    let disposed = false;
    let version = 0;
    let scanning = false;
    let scan: Promise<void> | undefined;
    let lifetime = new AbortController();
    const executions = new Set<Promise<void>>();
    const running = new Set<string>();

    function clearTimer(): void {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
    }

    let readFailures = 0;
    async function reschedule(): Promise<void> {
        // 多次变更可同时等待读盘，只有最后一次能安装定时器。满载时由结算唤醒，避免零延迟空转。
        const current = ++version;
        clearTimer();
        if (disposed || scanning || running.size >= MAX_CONCURRENT) return;
        let earliest;
        try {
            earliest = await store.earliestWake();
            if (current === version) readFailures = 0;
        } catch (err) {
            if (disposed || current !== version) return;
            // 数据损坏或版本不兼容不会因计时过去而恢复；等待用户恢复或定义变更。
            if (err instanceof SyntaxError || err instanceof UnsupportedAutomationVersion) {
                log.error('自动化清单不可用，已暂停调度，请检查文件或版本', { errorType: err.constructor.name });
                return;
            }
            // 磁盘瞬时故障时重读清单，不伪造到期任务。
            const delay = Math.min(60000, 1000 * 2 ** Math.min(readFailures++, 6));
            log.error('无法读取调度清单，稍后重试', { err, delay });
            timer = setTimeout(() => void reschedule(), delay);
            timer.unref?.();
            return;
        }
        if (disposed || current !== version || earliest === undefined) return;
        const delay = Math.max(0, Math.min(earliest - Date.now(), MAX_TIMER_DELAY_MS));
        timer = setTimeout(() => {
            scan = drive();
        }, delay);
        timer.unref?.();
    }

    async function execute(record: AutomationRecord, runId: string): Promise<void> {
        try {
            if (!(await store.markRunning(record.id, runId))) return;
            // markRunning 落盘期间也可能收到停机。
            if (disposed) {
                await store.releaseClaim(record.id, runId);
                return;
            }
            const result = await dispatchAutomation(record, dispatchDeps, lifetime.signal);
            await store.settle(record.id, runId, result);
            audit({
                event: 'settle',
                automationId: record.id,
                kind: record.schedule.kind,
                runId,
                outcome: result.outcome,
                steps: result.steps,
                error: result.error
            });
            publish({
                type: 'settle',
                automationId: record.id,
                title: record.title.replaceAll('{{time}}', dayjs(record.nextRunAt ?? Date.now()).format('HH:mm')),
                runId,
                outcome: result.outcome,
                delivery: result.delivery,
                conversationId: result.conversationId,
                error: result.error
            });
        } catch (error) {
            // dispatchAutomation 已内部兜底，这里仅防御其它意外异常。
            const message = error instanceof Error ? error.message : String(error);
            await store
                .settle(record.id, runId, { outcome: 'failed', retryable: false, error: message })
                .catch(() => undefined);
            audit({
                event: 'settle',
                automationId: record.id,
                runId,
                outcome: 'failed',
                error: message
            });
            publish({
                type: 'settle',
                automationId: record.id,
                title: record.title.replaceAll('{{time}}', dayjs(record.nextRunAt ?? Date.now()).format('HH:mm')),
                runId,
                outcome: 'failed',
                error: message
            });
            log.error('任务执行异常', { id: record.id, err: error });
        } finally {
            running.delete(record.id);
            void reschedule();
        }
    }

    async function drive(): Promise<void> {
        if (disposed || scanning) return;
        scanning = true;
        try {
            const now = Date.now();
            const due = await store.findDue(now);
            for (const record of due) {
                if (disposed || running.size >= MAX_CONCURRENT) break;
                if (running.has(record.id)) continue;
                // 错过触发窗口（misfire）：仅对计划触发点（非退避 retryAt）判定，超宽限则跳过不跑（§11 决策）。
                if (
                    record.retryAt === undefined &&
                    record.nextRunAt !== undefined &&
                    now - record.nextRunAt > MISFIRE_GRACE_MS
                ) {
                    const skipped = await store.skipMisfire(record.id, record.nextRunAt);
                    if (skipped) {
                        log.warn('任务错过触发窗口，已跳过', { id: record.id, scheduledAt: record.nextRunAt });
                        audit({
                            event: 'misfire',
                            automationId: record.id,
                            kind: record.schedule.kind,
                            scheduledAt: record.nextRunAt,
                            latencyMs: now - record.nextRunAt,
                            missed: 1
                        });
                        publish({ type: 'changed', automationId: record.id });
                    }
                    continue;
                }
                const scheduledAt = record.retryAt ?? record.nextRunAt ?? now;
                const runId = `${record.id}:${scheduledAt}`;
                const claimed = await store.claim(record.id, runId, scheduledAt);
                if (!claimed) continue; // 认领失败（并发已被别处拿走）跳过
                // 等待认领落盘时可能已经停机，不能在关闭后触发新的模型调用。
                if (disposed) {
                    await store.releaseClaim(record.id, runId);
                    break;
                }
                running.add(record.id);
                audit({
                    event: 'dispatch',
                    automationId: record.id,
                    kind: record.schedule.kind,
                    runId,
                    scheduledAt,
                    latencyMs: now - scheduledAt
                });
                publish({ type: 'dispatch', automationId: record.id, runId, scheduledAt });
                const pending = execute(claimed, runId);
                executions.add(pending);
                const release = () => executions.delete(pending);
                void pending.then(release, release);
            }
        } catch (error) {
            log.error('调度扫描失败', { err: error });
        } finally {
            scanning = false;
            await reschedule();
        }
    }

    return {
        async start() {
            disposed = false;
            if (lifetime.signal.aborted) lifetime = new AbortController();
            await store.recoverInterrupted().catch((err) => {
                // 下方 reschedule 统一报告不可调度的清单，避免打印 JSON 解析异常中的用户内容。
                if (!(err instanceof SyntaxError || err instanceof UnsupportedAutomationVersion))
                    log.warn('恢复在途任务失败', { err });
            });
            if (disposed) return;
            // 仅对定义变更重排；dispatch/settle 事件由 execute 的 finally 自行重排。
            unsubscribe = automationEvents.subscribe((event) => {
                if (event.type === 'changed') void reschedule();
            });
            await reschedule();
            log.info('自动化任务调度器已启动');
        },
        async dispose() {
            disposed = true;
            lifetime.abort();
            version++;
            clearTimer();
            unsubscribe?.();
            unsubscribe = null;
            await scan;
            await Promise.allSettled(executions);
        },
        requestReschedule() {
            void reschedule();
        }
    };
}
