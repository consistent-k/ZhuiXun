import type { GoalView } from '@/types/goal';
import request, { type BaseResponse } from '@/utils/request';

function target(sessionId: string, action: string, goal?: GoalView) {
    const url = '/api/goal/' + encodeURIComponent(sessionId) + '/' + action;
    return goal?.executionId
        ? url + '?executionId=' + encodeURIComponent(goal.executionId) + '&revision=' + (goal.revision ?? 0)
        : url;
}

/** 取某会话的自驱状态（无则 null） */
export function fetchGoalApi(sessionId: string): Promise<BaseResponse<GoalView | null>> {
    return request.get('/api/goal', { params: { sessionId } });
}

export function changeGoalApi(
    sessionId: string,
    action: 'pause' | 'resume',
    goal?: GoalView
): Promise<BaseResponse<GoalView>> {
    return request.post(target(sessionId, action, goal));
}

/** 停止某会话的自驱循环 */
export function disarmGoalApi(sessionId: string, goal?: GoalView): Promise<BaseResponse<GoalView>> {
    return request.post(target(sessionId, 'disarm', goal));
}
