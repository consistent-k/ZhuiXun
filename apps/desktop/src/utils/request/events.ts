import { API_BASE_URL, authHeaders } from './index';

/**
 * 订阅后端命名 JSON 事件：无 token 优先原生重连，有 token（或无 EventSource）走 fetch。
 * 三个业务 service 共用传输、解析和取消；fetch 错误交回调用方，避免与 hook 重复重连。
 * 解析范围维持现有 Hono 单行 JSON/LF 记录契约，非法 JSON/消费者异常不终止订阅。
 */
export function subscribeJsonEvents<T>(
    path: string,
    expectedEvent: string,
    onEvent: (event: T) => void,
    onError?: (error: unknown) => void
): () => void {
    const url = `${API_BASE_URL}${path}`;
    const headers = authHeaders();
    const hasAuthToken = Object.keys(headers).length > 0;

    if (!hasAuthToken && typeof EventSource !== 'undefined') {
        const es = new EventSource(url);
        const handler = (e: MessageEvent) => {
            try {
                onEvent(JSON.parse(e.data) as T);
            } catch {
                /* 忽略解析失败 */
            }
        };
        es.addEventListener(expectedEvent, handler as EventListener);
        es.onerror = () => {};
        return () => es.close();
    }

    const controller = new AbortController();
    void (async () => {
        try {
            const resp = await fetch(url, {
                headers: { Accept: 'text/event-stream', ...headers },
                signal: controller.signal
            });
            // fetch 对 HTTP 错误会正常 resolve，结束或缺失的响应体也需要通知上层重连。
            if (!resp.ok) {
                await resp.body?.cancel();
                throw new Error(`Event stream HTTP ${resp.status}`);
            }
            if (!resp.body) throw new Error('Event stream has no body');
            const reader = resp.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
                const { done, value } = await reader.read();
                if (done) throw new Error('Event stream ended');
                buffer += decoder.decode(value, { stream: true });
                const records = buffer.split('\n\n');
                buffer = records.pop() ?? '';
                for (const record of records) {
                    let eventName = 'message';
                    let data = '';
                    for (const line of record.split('\n')) {
                        if (line.startsWith('event:')) eventName = line.slice(6).trim();
                        else if (line.startsWith('data:')) data += line.slice(5).trim();
                    }
                    if (controller.signal.aborted) return;
                    if (eventName !== expectedEvent || !data) continue;
                    try {
                        onEvent(JSON.parse(data) as T);
                    } catch {
                        /* 忽略解析失败 */
                    }
                }
            }
        } catch (err) {
            if (!controller.signal.aborted) onError?.(err);
        }
    })();

    return () => controller.abort();
}
