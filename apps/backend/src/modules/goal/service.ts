import type { GoalView } from '@zhuixun/shared';

import { getAppSettings } from '@/config/settings-store';
import { createLogger } from '@/platform/logging/index';

import { GoalCheckpoints } from './checkpoints';

const log = createLogger('GoalService');

/** 轮数硬上限：即使请求传入更大值也截断，防止无限自驱。 */
export const MAX_GOAL_ROUNDS = 50;

/** 自驱轮次回灌 prompt：带上轮次与原始目标，要求基于会话进展继续推进。 */
function buildGoalRoundPrompt(goal: GoalRecord): string {
    return [
        `<goal_round round="${goal.roundsStarted}" max="${goal.maxRounds}">`,
        '你正在自驱执行同一个目标。请基于当前会话已有的进展继续推进下一步，不要重复已经完成的工作。先核对已交付文件与任务状态，遇到失败请解释原因并调整方法。对发送、写入等可能已生效的操作，无法核实时先请求确认。',
        '请先核对目标和实际结果。仅在全部达成后给出结论，并在回复最后一行单独写 <goal_done>。',
        '',
        `目标：${goal.goal}`,
        '</goal_round>'
    ].join('\n');
}

/** 执行状态仅在进程内有效；未完成目标可在重启后手动续跑。 */
export interface GoalRecord {
    sessionId: string;
    goal: string;
    status: GoalView['status'];
    roundsStarted: number;
    maxRounds: number;
    lastRoundAt?: number;
    note?: string;
    canResume?: boolean;
}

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
 * - 每轮结束后检查 <goal_done>，达成或失败/触顶则 blocked；
 * - 唤醒节流由 SessionRuntime 统一处理（排队时回退本轮计数，等下一次空闲）。
 */
export class GoalService {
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
                const canResume = entry.roundsStarted < entry.maxRounds;
                this.goals.set(entry.sessionId, {
                    ...entry,
                    status: 'blocked',
                    canResume,
                    note: canResume ? '重启后请先核对进度' : '已达最大轮数'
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
        await this.checkpoints?.flush();
    }

    /** 武装（重新武装会从第 0 轮开始）。maxRounds 缺省取应用设置，硬上限 50。 */
    arm(sessionId: string, goal: string, maxRounds?: number): GoalView {
        const text = goal.trim();
        if (!text) throw new Error('目标不能为空');
        const configured = getAppSettings().goalMaxRounds;
        const limit = Math.min(MAX_GOAL_ROUNDS, Math.max(1, Math.round(maxRounds ?? configured)));
        const record: GoalRecord = {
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
        if (sessionId === undefined) this.goals.clear();
        else {
            const record = this.goals.get(sessionId);
            this.goals.delete(sessionId);
            // 回滚不切换会话，前端不会重新拉取目标。同步撤下旧目标，避免留下无效的继续按钮。
            if (record) this.deps.emit({ ...toGoalView(record), status: 'disarmed', canResume: false });
        }
        this.checkpoints?.save(this.list());
    }

    pause(sessionId: string) {
        const record = this.goals.get(sessionId);
        if (
            !record ||
            (record.status !== 'running' && record.status !== 'armed') ||
            record.roundsStarted >= record.maxRounds
        )
            return null;
        this.block(record, '已暂停后续轮次', true);
        return toGoalView(record);
    }

    resume(sessionId: string) {
        const record = this.goals.get(sessionId);
        if (
            !record?.canResume ||
            record.status !== 'blocked' ||
            this.deps.isBusy(sessionId) ||
            record.roundsStarted >= record.maxRounds
        )
            return null;
        record.status = 'armed';
        record.canResume = undefined;
        record.note = undefined;
        void this.advance(sessionId);
        return toGoalView(record);
    }

    disarm(sessionId: string): GoalView | null {
        const record = this.goals.get(sessionId);
        if (!record) return null;
        record.status = 'disarmed';
        record.canResume = undefined;
        record.note = '已手动解除自驱';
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

    private handleTurnEnd(event: GoalTurnEndEvent): void {
        if (event.source !== 'goal') return;
        const record = this.goals.get(event.sessionId);
        if (!record) return;
        // 暂停只阻止下一轮。当前轮已完成目标时，不再显示可继续按钮。
        if (record.canResume && event.goalDone && event.outcome === 'completed') {
            this.block(record, '目标已完成');
            return;
        }
        if (record.status !== 'running') return;
        // turn-end 先于 idle。直接使用本轮结果，避免延迟回读误取上一轮，续跑只由 idle 触发。
        if (event.outcome !== 'completed')
            this.block(record, event.outcome === 'aborted' ? '本轮被中断' : '本轮执行失败', true);
        else if (event.goalDone) this.block(record, '目标已完成');
    }

    private block(record: GoalRecord, note: string, resumable = false): void {
        record.canResume = resumable && record.roundsStarted < record.maxRounds;
        record.status = 'blocked';
        record.note = note;
        this.emit(record);
        log.info('GoalBlocked', { sessionId: record.sessionId, note, roundsStarted: record.roundsStarted });
    }

    private async advance(sessionId: string): Promise<void> {
        const record = this.goals.get(sessionId);
        if (!record) return;
        if (record.status !== 'armed' && record.status !== 'running') return;

        if (this.deps.isBusy(sessionId)) return;
        if (record.roundsStarted >= record.maxRounds) {
            this.block(record, `已达最大轮数 ${record.maxRounds}`);
            return;
        }
        record.roundsStarted += 1;
        record.status = 'running';
        record.lastRoundAt = Date.now();
        record.note = undefined;
        this.emit(record);

        const text = buildGoalRoundPrompt(record);
        // 自驱有自己的 maxRounds 熔断，不走 SessionRuntime 的「连续唤醒」预算，否则 3 轮就被掐断。
        const result = this.deps.deliver(sessionId, text, 'goal', { bypassThrottle: true });
        if (result === 'queued') {
            // 没真正开轮：回退计数，等唤醒预算/忙闲恢复后的下一次 idle 再试。
            record.roundsStarted = Math.max(0, record.roundsStarted - 1);
            record.status = 'armed';
            record.note = '唤醒节流中，等待下一次空闲';
            this.emit(record);
            log.info('GoalRoundDeferred', { sessionId, roundsStarted: record.roundsStarted });
        }
    }

    private emit(record: GoalRecord): void {
        this.checkpoints?.save(this.list());
        this.deps.emit(toGoalView(record));
    }
}

function toGoalView(record: GoalRecord): GoalView {
    return {
        sessionId: record.sessionId,
        goal: record.goal,
        status: record.status,
        roundsStarted: record.roundsStarted,
        maxRounds: record.maxRounds,
        lastRoundAt: record.lastRoundAt,
        note: record.note,
        canResume: record.canResume
    };
}
