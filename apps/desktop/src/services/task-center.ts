import type { GoalArmRequest, GoalView, GoalDetail, TaskCenterView, DeliveryRequest } from '@zhuixun/shared';

import request from '@/utils/request';
export const getCenter = () => request.get<TaskCenterView>('/api/task-center', { hideError: true });
export const getDetail = (id: string) =>
    request.get<GoalDetail>('/api/task-center/' + encodeURIComponent(id), { hideError: true });
export const startGoal = (data: Omit<GoalArmRequest, 'sessionId'>) => request.post<GoalView>('/api/goal', { data });
export const controlGoal = (goal: GoalView, action: 'pause' | 'resume' | 'disarm' | 'amend', instruction?: string) =>
    request.post<GoalView>(
        '/api/goal/' +
            encodeURIComponent(goal.sessionId) +
            '/' +
            action +
            '?executionId=' +
            encodeURIComponent(goal.executionId ?? '') +
            '&revision=' +
            (goal.revision ?? 0),
        { data: { instruction, executionId: goal.executionId } }
    );
export const cancelJob = (id: string) => request.post('/api/jobs/' + encodeURIComponent(id) + '/cancel');

export const decideDelivery = (id: string, data: DeliveryRequest) =>
    request.post<GoalView>('/api/task-center/' + encodeURIComponent(id) + '/decision', { data });
