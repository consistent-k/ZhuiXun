import type { JobView } from '@/types/job';
import type { SessionEvent } from '@/types/session';
import request, { type BaseResponse } from '@/utils/request';
import { subscribeJsonEvents } from '@/utils/request/events';

/** 后台任务列表 */
export function fetchJobsApi(): Promise<BaseResponse<JobView[]>> {
    return request.get('/api/jobs');
}

/** 取消后台任务 */
export function cancelJobApi(id: string): Promise<BaseResponse<JobView>> {
    return request.post(`/api/jobs/${encodeURIComponent(id)}/cancel`);
}

/**
 * 订阅会话运行事件 SSE（后台完成唤醒 / 自驱轮次 / Job 状态）。
 * 与自动化事件 SSE 同构：默认 EventSource，配置了 auth token 时回退 fetch 流解析。事件名固定 `session`。
 */
export function subscribeSessionEvents(
    onEvent: (event: SessionEvent) => void,
    onError?: (err: unknown) => void,
    ready?: () => void
): () => void {
    return subscribeJsonEvents('session', onEvent, onError, ready);
}
