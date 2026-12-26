import type { DeliveryDeferReason, SessionEvent, SessionEventSource, SessionTurnOutcome } from '@zhuixun/shared';

import { getAppSettings } from '@/config/settings-store';
import { createLogger } from '@/platform/logging/index';

import { desktopApprovalGrants } from './approval-grants';

const log = createLogger('SessionRuntime');

/** 一次待投递的后台消息（Job 完成通知 / Goal 轮次回灌）。 */
interface PendingDelivery {
    failures?: number;
    text: string;
    source: SessionEventSource;
}

/** 会话运行态（进程本地，不持久化）。 */
interface SessionState {
    /** 正在跑的轮数（>0 即 busy）。用计数而非布尔，避免异常路径漏减后永久卡死。 */
    busy: number;
    /** 因 busy / 节流而排队的投递。 */
    inbox: PendingDelivery[];
    /** 连续自动唤醒次数：真人输入归零（对齐 deepseek-harness tool-jobs 的 spentWakes）。 */
    spentWakes: number;
    lastHumanInputAt?: number;
}

/** 后台唤醒的启动器：由装配点注入（chat/background.ts），避免 runtime 反向依赖 runChatTurn。 */
export type SessionTurnStarter = (req: { sessionId: string; text: string; source: SessionEventSource }) => void;

/** 会话空闲监听器（Goal 自驱循环据此推进下一轮）。 */
export type SessionIdleListener = (sessionId: string) => void;

class SessionEventBus {
    private listeners = new Set<(event: SessionEvent) => void>();

    emit(event: SessionEvent): void {
        for (const fn of this.listeners) {
            try {
                fn(event);
            } catch (error) {
                log.warn('会话事件监听器抛错（忽略）', { err: error });
            }
        }
    }

    subscribe(fn: (event: SessionEvent) => void): () => void {
        this.listeners.add(fn);
        return () => this.listeners.delete(fn);
    }
}

/** 会话事件总线：SSE `/api/session/events` 与前端 store 订阅。 */
export const sessionEvents = new SessionEventBus();

/**
 * 会话运行态中心：忙闲登记、后台投递、唤醒节流、空闲通知。
 *
 * 关键不变量：
 * - `beginTurn` / `endTurn` 必须成对（后台路径由 background.ts 负责，HTTP 路径由 runChatTurn 负责）；
 * - 只有 `busy === 0` 且唤醒预算未耗尽时才立即开轮，否则进 inbox，等下一次空闲再投递；
 * - 真人输入（source=user）重置 `spentWakes`，避免自动循环饿死用户交互。
 */
export class SessionRuntime {
    private states = new Map<string, SessionState>();
    private starter: SessionTurnStarter | null = null;
    private removing = new Set<string>();
    private clearing = false;
    private projectTurns = new Map<string, Set<symbol>>();
    private projectRemovals = new Map<string, symbol>();

    // 首条消息落盘前项目索引还查不到会话。允许多个轮次共用项目，删除期间则互斥。
    enterProjectTurn(id: string): (() => void) | undefined {
        if (this.projectRemovals.has(id)) return;
        const turns = this.projectTurns.get(id) ?? new Set<symbol>();
        const token = Symbol();
        turns.add(token);
        this.projectTurns.set(id, turns);
        return () => {
            if (turns.delete(token) && !turns.size && this.projectTurns.get(id) === turns) this.projectTurns.delete(id);
        };
    }

    reserveProjectRemoval(id: string): (() => void) | undefined {
        if (this.projectTurns.has(id) || this.projectRemovals.has(id)) return;
        const token = Symbol();
        this.projectRemovals.set(id, token);
        return () => {
            if (this.projectRemovals.get(id) === token) this.projectRemovals.delete(id);
        };
    }

    private reservations = new Map<string, symbol>();
    private idleListeners = new Set<SessionIdleListener>();

    private stateOf(sessionId: string): SessionState {
        let state = this.states.get(sessionId);
        if (!state) {
            state = { busy: 0, inbox: [], spentWakes: 0 };
            this.states.set(sessionId, state);
        }
        return state;
    }

    /** 注入后台启动器（bootstrap 装配时调用）。 */
    setStarter(starter: SessionTurnStarter | null): void {
        this.starter = starter;
    }

    /** 订阅「会话空闲」事件，返回取消订阅函数。 */
    onIdle(listener: SessionIdleListener): () => void {
        this.idleListeners.add(listener);
        return () => this.idleListeners.delete(listener);
    }

    isRemoving(sessionId: string) {
        return this.clearing || this.removing.has(sessionId);
    }

    /** 删除项目时按实际关联会话一次性占用，避免先删掉部分会话才发现另一个仍在生成。 */
    async removeIdle<T>(
        target: string | readonly string[] | undefined,
        remove: () => Promise<T>
    ): Promise<{ value: T } | undefined> {
        const ids = typeof target === 'string' ? [target] : target;
        if (ids === undefined) {
            if (
                this.clearing ||
                this.removing.size ||
                this.reservations.size ||
                [...this.states.values()].some((state) => state.busy > 0)
            )
                return;
            this.clearing = true;
        } else {
            if (ids.some((id) => this.isBusy(id))) return;
            for (const id of ids) this.removing.add(id);
        }
        let removed = false;
        try {
            const value = await remove();
            // 删除成功后丢弃该会话尚未消费的唤醒，避免释放占用时重新创建会话。
            if (ids === undefined) this.states.clear();
            else for (const id of ids) this.states.delete(id);
            removed = true;
            desktopApprovalGrants.forget(ids);
            return { value };
        } finally {
            if (ids === undefined) this.clearing = false;
            else for (const id of ids) this.removing.delete(id);
            if (!removed) {
                for (const key of ids ?? this.states.keys()) this.notifyIdle(key);
            }
        }
    }

    isBusy(sessionId: string): boolean {
        return (
            this.isRemoving(sessionId) ||
            this.reservations.has(sessionId) ||
            (this.states.get(sessionId)?.busy ?? 0) > 0
        );
    }

    /** 在读取会话前同步占用，避免回滚与新一轮准备同时基于旧历史执行。预占不发布虚假的轮次事件。 */
    reserveIdle(sessionId: string): (() => void) | undefined {
        if (this.isBusy(sessionId)) return;
        const token = Symbol();
        this.reservations.set(sessionId, token);
        return () => {
            if (this.reservations.get(sessionId) !== token) return;
            this.reservations.delete(sessionId);
            if (this.isBusy(sessionId)) return;
            this.notifyIdle(sessionId);
        };
    }

    /** 取连续唤醒次数（测试/排障）。 */
    spentWakesOf(sessionId: string): number {
        return this.states.get(sessionId)?.spentWakes ?? 0;
    }

    /** 取 inbox 长度（测试/排障）。 */
    inboxSizeOf(sessionId: string): number {
        return this.states.get(sessionId)?.inbox.length ?? 0;
    }

    /** 真人输入：重置唤醒预算。HTTP 路由在开始一轮前调用，确保用户主动说话后自动循环可以继续。 */
    noteHumanInput(sessionId: string): void {
        const state = this.stateOf(sessionId);
        state.spentWakes = 0;
        state.lastHumanInputAt = Date.now();
    }

    /** 登记一轮开始（busy++）。真人输入同时重置唤醒预算。 */
    beginTurn(sessionId: string, source: SessionEventSource): void {
        const state = this.stateOf(sessionId);
        state.busy += 1;
        if (source === 'user') {
            state.spentWakes = 0;
            state.lastHumanInputAt = Date.now();
        }
        sessionEvents.emit({ type: 'turn-start', sessionId, source });
    }

    /** 登记一轮结束（busy--）；归零时投递一条排队消息并通知空闲监听器（如 Goal）。 */
    endTurn(sessionId: string, source: SessionEventSource, outcome: SessionTurnOutcome, goalDone = false): void {
        const state = this.stateOf(sessionId);
        state.busy = Math.max(0, state.busy - 1);
        sessionEvents.emit({
            type: 'turn-end',
            sessionId,
            source,
            outcome,
            ...(source === 'goal' && goalDone ? { goalDone: true } : {})
        });
        if (this.isBusy(sessionId)) return;
        this.notifyIdle(sessionId);
    }

    private notifyIdle(sessionId: string) {
        // 防止在流结束回调的调用栈里同步再开一轮（会与 SDK 的 onEnd 重入）。
        queueMicrotask(() => {
            if (this.isBusy(sessionId)) return;
            this.drainOne(sessionId);
            for (const listener of this.idleListeners) {
                try {
                    listener(sessionId);
                } catch (error) {
                    log.warn('空闲监听器抛错（忽略）', { sessionId, err: error });
                }
            }
        });
    }

    /**
     * 投递一条后台消息（Job 完成 / Goal 轮次）。
     * 返回 'started' 表示已立即开轮，'queued' 表示因 busy 或节流进入 inbox。
     *
     * `bypassThrottle` 供 Goal 使用：自驱循环有自己的 maxRounds 熔断，不应再被
     * 「连续唤醒」预算提前掐断；且它不消耗预算，避免把后续 Job 完成通知一起饿死。
     */
    deliver(
        sessionId: string,
        text: string,
        source: SessionEventSource,
        opts?: { bypassThrottle?: boolean }
    ): 'started' | 'queued' {
        const state = this.stateOf(sessionId);
        const max = getAppSettings().maxConsecutiveWakes;
        // 自驱调度由 GoalService 独占。旧提示若同时进入 inbox，暂停或替换目标后仍会被误投递。
        if (source === 'goal' && opts?.bypassThrottle) {
            if (!this.starter) throw Error('后台服务未就绪');
            if (this.isBusy(sessionId)) return 'queued';
        }
        if (this.isBusy(sessionId) || !this.starter) {
            return this.enqueue(sessionId, { text, source }, 'busy');
        }
        if (!opts?.bypassThrottle && state.spentWakes >= max) {
            log.info('连续唤醒达上限，改为排队注入', { sessionId, source, spentWakes: state.spentWakes, max });
            return this.enqueue(sessionId, { text, source }, 'throttled');
        }
        return this.start(sessionId, { text, source }, opts?.bypassThrottle === true) ? 'started' : 'queued';
    }

    private enqueue(sessionId: string, item: PendingDelivery, reason: DeliveryDeferReason): 'queued' {
        const state = this.stateOf(sessionId);
        // 队列满时保留先到的消息，并向上游明确报告拒收。
        if (state.inbox.length >= 256) throw Error('会话待投递通知已满');
        state.inbox.push(item);
        sessionEvents.emit({
            type: 'delivery',
            sessionId,
            source: item.source,
            queued: true,
            reason,
            spentWakes: state.spentWakes
        });
        return 'queued';
    }

    /** 空闲时最多投递一条，避免一次完成后连续开多轮把用户淹没。 */
    private drainOne(sessionId: string): void {
        const state = this.states.get(sessionId);
        if (!state || state.busy > 0 || state.inbox.length === 0 || !this.starter) return;
        const max = getAppSettings().maxConsecutiveWakes;
        if (state.spentWakes >= max) {
            log.info('唤醒预算耗尽，排队消息继续等待真人输入', { sessionId, spentWakes: state.spentWakes });
            return;
        }
        const next = state.inbox.shift();
        if (next) this.start(sessionId, next);
    }

    private start(sessionId: string, item: PendingDelivery, bypassThrottle = false): boolean {
        const state = this.stateOf(sessionId);
        if (!bypassThrottle) state.spentWakes += 1;
        sessionEvents.emit({
            type: 'delivery',
            sessionId,
            source: item.source,
            queued: false,
            spentWakes: state.spentWakes
        });
        try {
            this.starter?.({ sessionId, text: item.text, source: item.source });
            return true;
        } catch (error) {
            // 启动失败不应永久占用预算/忙闲：回滚预算并记录（busy 由调用方在 finally 里减）。
            if (!bypassThrottle) state.spentWakes = Math.max(0, state.spentWakes - 1);
            log.error('后台会话启动失败', { sessionId, source: item.source, err: error });
            if (bypassThrottle && item.source === 'goal') throw error;
            if (state.inbox.length >= 256) throw error;
            state.inbox.unshift(item);
            // 空闲启动失败不会有 turn-end 事件。只重试队首原消息，删除会话后旧定时器失效。
            const failures = (item.failures ?? 0) + 1;
            item.failures = failures;
            const starter = this.starter;
            if (failures <= 3) {
                const timer = setTimeout(
                    () => {
                        if (
                            this.starter === starter &&
                            this.states.get(sessionId) === state &&
                            state.inbox[0] === item &&
                            item.failures === failures &&
                            !this.isBusy(sessionId)
                        )
                            this.drainOne(sessionId);
                    },
                    250 * 2 ** (failures - 1)
                );
                timer.unref?.();
            }
            return false;
        }
    }

    /** 测试用：清空全部运行态。 */
    reset(): void {
        this.clearing = false;
        this.removing.clear();
        this.reservations.clear();
        this.projectTurns.clear();
        this.projectRemovals.clear();
        this.states.clear();
        this.starter = null;
        this.idleListeners.clear();
    }
}

/** 全局单例（进程内单用户桌面）。 */
export const sessionRuntime = new SessionRuntime();

/** 订阅会话事件（SSE / 测试）。 */
export function subscribeSessionEvents(fn: (event: SessionEvent) => void): () => void {
    return sessionEvents.subscribe(fn);
}
