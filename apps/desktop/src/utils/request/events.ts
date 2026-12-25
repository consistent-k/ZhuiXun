import { API_BASE_URL, authHeaders } from './index';

type Listener = { event: string; receive: (value: unknown) => void; error?: (err: unknown) => void };
const listeners = new Set<Listener>();
let close: (() => void) | undefined;

// 每个页面只占用一条 SSE，避免两个标签页的常驻订阅阻塞历史消息请求。
export function subscribeJsonEvents<T>(
    expectedEvent: 'automation' | 'channel' | 'session',
    onEvent: (event: T) => void,
    onError?: (error: unknown) => void
): () => void {
    const listener: Listener = { event: expectedEvent, receive: (value) => onEvent(value as T), error: onError };
    listeners.add(listener);
    close ??= connect();
    return () => {
        if (!listeners.delete(listener) || listeners.size) return;
        close?.();
        close = undefined;
    };
}

function dispatch(name: string, data: string) {
    let value: unknown;
    try {
        value = JSON.parse(data);
    } catch {
        return;
    }
    for (const listener of listeners) {
        if (listener.event !== name) continue;
        try {
            listener.receive(value);
        } catch {
            /* 单个订阅异常不能中断其他消费者 */
        }
    }
}

function connect() {
    const url = `${API_BASE_URL}/api/session/events?scope=all`;
    const headers = authHeaders();
    const hasAuthToken = Object.keys(headers).length > 0;

    if (!hasAuthToken && typeof EventSource !== 'undefined') {
        const es = new EventSource(url);
        for (const name of ['automation', 'channel', 'session']) {
            es.addEventListener(name, (e) => dispatch(name, (e as MessageEvent).data));
        }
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
                    if (data && eventName !== 'ping') dispatch(eventName, data);
                }
            }
        } catch (err) {
            // 同步抛错时也要等 connect 返回后再清理。
            await Promise.resolve();
            if (controller.signal.aborted) return;
            controller.abort();
            const failed = [...listeners];
            listeners.clear();
            close = undefined;
            for (const listener of failed) listener.error?.(err);
        }
    })();

    return () => controller.abort();
}
