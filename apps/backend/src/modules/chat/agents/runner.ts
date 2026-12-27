/** 执行入口保持稳定，具体模式与审批、循环、工具装配分别维护。 */
export type { AgentWorkspace, AgentRuntimeOptions, TurnFlags, HistoryMessage } from './types';
export { buildToolApproval, type ToolApprovalOptions } from './assembly/approval';
export { createTurnLoopGuard, createTurnFlags } from './assembly/loop-settings';
export { createRoutedAgent } from './modes/routed';
export { createProgressiveAgent } from './modes/progressive';
export {
    createAutomationRunAgent,
    createChannelRunAgent,
    type AutomationRunFn,
    type AutomationRunResult
} from './modes/unattended';
