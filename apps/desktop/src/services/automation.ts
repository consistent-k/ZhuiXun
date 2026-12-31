import type {
    AutomationCreateRequest,
    AutomationEvent,
    AutomationFilter,
    AutomationRunsPage,
    AutomationUpdateRequest,
    AutomationView
} from '@/types/automation';
import request, { type BaseResponse } from '@/utils/request';
import { subscribeJsonEvents } from '@/utils/request/events';

/** 任务列表（可按启用/停用/全部筛选） */
export function fetchAutomationsApi(status: AutomationFilter = 'all'): Promise<BaseResponse<AutomationView[]>> {
    return request.get('/api/automation', { params: { status }, hideError: true });
}

/** 创建任务 */
export function createAutomationApi(payload: AutomationCreateRequest): Promise<BaseResponse<AutomationView>> {
    return request.post('/api/automation', { data: payload });
}

/** 编辑任务 */
export function updateAutomationApi(
    id: string,
    payload: AutomationUpdateRequest
): Promise<BaseResponse<AutomationView>> {
    return request.put(`/api/automation/${encodeURIComponent(id)}`, { data: payload });
}

/** 删除任务 */
export function deleteAutomationApi(id: string): Promise<BaseResponse<{ ok: boolean }>> {
    return request.delete(`/api/automation/${encodeURIComponent(id)}`);
}

/** 启停任务 */
export function setAutomationEnabledApi(id: string, enabled: boolean): Promise<BaseResponse<AutomationView>> {
    return request.put(`/api/automation/${encodeURIComponent(id)}/enabled`, { data: { enabled } });
}

/** 立即运行一次（Run Now） */
export function runAutomationApi(id: string): Promise<BaseResponse<{ runId: string }>> {
    return request.post(`/api/automation/${encodeURIComponent(id)}/run`);
}

/** 运行历史（分页） */
export function fetchAutomationRunsApi(
    id: string,
    params: { page?: number; pageSize?: number } = {}
): Promise<BaseResponse<AutomationRunsPage>> {
    return request.get(`/api/automation/${encodeURIComponent(id)}/runs`, { params, hideError: true });
}

/**
 * 订阅自动化任务事件 SSE。返回取消订阅函数。
 *
 * 与渠道事件 SSE 同款：默认走原生 EventSource（自带重连），仅在配置了 auth token 时回退 fetch
 * 流解析（EventSource 无法附带自定义鉴权头）。事件名固定 `automation`，data 为 AutomationEvent JSON。
 */
export function subscribeAutomationEvents(
    onEvent: (event: AutomationEvent) => void,
    onError?: (err: unknown) => void,
    ready?: () => void
): () => void {
    return subscribeJsonEvents('automation', onEvent, onError, ready);
}
