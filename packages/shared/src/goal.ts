import type { AutomationRunView } from './automation';
import type { AgentRun } from './delegation';
import type { DeliveryCheck, DeliveryDecision } from './delivery';
import type { ExecutionUsage } from './execution';
import type { JobView } from './job';
import type { Task } from './task';
import type { WorkspaceSummary } from './workspace';
/**
 * 自驱循环（Goal）跨 HTTP 契约 DTO。
 *
 * 持久化未完成目标和轮数，重启后一律等待人工确认。
 * 它只描述「某会话当前是否在按目标自动回灌」，与定时任务/后台任务的持久化记录无关。
 */

/** 自驱状态：armed 已武装待下一轮、running 正在跑本轮、blocked 触顶熔断、disarmed 已解除。 */
export type GoalStatus = 'armed' | 'running' | 'blocked' | 'disarmed';

/** 自驱循环视图。 */
export interface GoalView extends GoalProgress {
    sessionId: string;
    /** 目标描述（原样回灌进每轮 prompt）。 */
    goal: string;
    status: GoalStatus;
    /** 已开始的轮数。 */
    roundsStarted: number;
    /** 轮数上限（熔断阈值）。 */
    maxRounds: number;
    /** 最近一轮开始时间（epoch ms）。 */
    lastRoundAt?: number;
    /** 阻断/结束原因，供前端展示。 */
    note?: string;
    canResume?: boolean;
}

/** 武装自驱循环请求（工具/HTTP 共用语义）。 */
export interface GoalArmRequest extends GoalOptions {
    sessionId: string;
    goal: string;
    /** 缺省 5，硬上限见后端 MAX_GOAL_ROUNDS。 */
    maxRounds?: number;
}

/** 目标额度在轮次边界核对，已经发起的请求可能超出阈值。 */
export interface GoalLimits {
    tokens?: number;
    minutes?: number;
    tools?: number;
    agents?: number;
    amount?: number;
    currency?: 'CNY' | 'USD';
}
export interface GoalRound extends ExecutionUsage {
    turnId: string;
    endedAt: number;
    elapsedMs: number;
    summary: string;
    taskIds: string[];
    issue?: string;
    needsInput?: boolean;
    pendingApproval?: boolean;
    proposalIds?: string[];
    reviewed?: boolean;
}
export interface GoalOptions {
    criteria?: string;
    limits?: GoalLimits;
    requireReview?: boolean;
    requireArtifact?: boolean;
}
export interface GoalProgress extends GoalOptions {
    /** 同一组交付沿用首次执行 ID，每次重新交付保留独立的执行与验收记录。 */
    deliveryGroup?: string;
    decision?: DeliveryDecision;
    executionId?: string;
    createdAt?: number;
    endedAt?: number;
    rounds?: GoalRound[];
    resolution?: 'completed' | 'stopped' | 'exhausted';
    instruction?: string;
    pausedByUser?: boolean;
    revision?: number;
    inFlight?: boolean;
    awaitingApproval?: boolean;
}

export interface TaskCenterView {
    goals: GoalView[];
    jobs: JobView[];
    automations: (AutomationRunView & { title: string })[];
}
export interface GoalDetail {
    delivery?: DeliveryCheck;
    tasks: Task[];
    runs: AgentRun[];
    work: WorkspaceSummary[];
}
