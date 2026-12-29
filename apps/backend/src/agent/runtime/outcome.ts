import type { SessionEventSource, SessionTurnOutcome } from '@zhuixun/shared';

import type { LoopStopReason } from '@/agent/loop/guard';

export interface TurnFacts {
    origin: SessionEventSource;
    aborted: boolean;
    failed: boolean;
    saved: boolean;
    pending: boolean;
    stopReason?: LoopStopReason;
    goalSubmitted?: boolean;
}

// SDK 正常结束、会话写回与目标交付是三个不同的判断。后台没有前端可以补存。
export function settleTurn(facts: TurnFacts) {
    const { origin, aborted, failed, saved, pending, stopReason, goalSubmitted } = facts;
    const deliveryFailed = !saved && (pending || origin !== 'user');
    const stopped = aborted || !!stopReason;
    const outcome: SessionTurnOutcome =
        deliveryFailed || failed
            ? 'failed'
            : aborted || (origin === 'goal' && (pending || stopped))
              ? 'aborted'
              : 'completed';
    const workspaceStatus = deliveryFailed
        ? 'failed'
        : pending
          ? 'waiting'
          : aborted
            ? 'stopped'
            : failed
              ? 'failed'
              : stopped
                ? 'stopped'
                : 'completed';
    const goalDone = origin === 'goal' && outcome === 'completed' && saved && goalSubmitted === true;
    return { result: { outcome, goalDone }, workspaceStatus, deliveryFailed } as const;
}

// 后台独立任务和定时任务共享执行中断判定。Job 有独立结果台账，通知写回失败不重跑工具。
export function executionError(reason?: string) {
    if (reason === 'automation_failed') return '任务未完成';
    if (reason === 'missing_submission') return '未提交定时任务执行结果';
    if (reason === 'uncollected_agents') return '定时任务未领取全部子任务结果';
    return reason && reason !== 'stop' ? '执行提前结束（' + reason + '），请核对已完成的操作' : undefined;
}
