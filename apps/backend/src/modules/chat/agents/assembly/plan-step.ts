import type { TurnFlags } from '../types';

// SDK 并行执行同一步工具，必须在第一次 await 前同步占位。已关联或显式独立的派发不占位。
export function claimPlanStep(flags: TurnFlags, action: 'create' | 'unlinked') {
    if (flags.planAction && flags.planAction !== action)
        return '不能同一步创建清单并派发未关联工作。请先单独创建清单，再按返回的 taskId 派发。';
    flags.planAction = action;
}
