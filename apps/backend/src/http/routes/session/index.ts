import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';

import { automationEvents } from '@/modules/automation';
import { channelEvents } from '@/modules/channels';
import { subscribeSessionEvents } from '@/modules/chat';
import { createLogger } from '@/platform/logging/index';

const log = createLogger('SessionRoute');

/** SSE 保活心跳间隔（与 automation/channels 一致）。 */
const SSE_PING_MS = 25_000;

/**
 * 会话运行事件路由。
 *
 * 后台任务完成唤醒、自驱循环推进都发生在没有 HTTP 请求的情况下，前端靠这条 SSE 感知：
 * 侧栏上浮、当前会话重载、Job 完成 toast、Goal 状态更新。
 */
export function createSessionRouter(): Hono {
    const router = new Hono();

    /** GET /api/session/events — SSE：轮次起止 / 后台投递 / Job / Goal 状态。 */
    router.get('/api/session/events', (c) => {
        return streamSSE(c, async (stream) => {
            const publish = (event: string) => (payload: unknown) => {
                void stream.writeSSE({ event, data: JSON.stringify(payload) });
            };
            const stops = [subscribeSessionEvents(publish('session'))];
            // 多标签下三条常驻 SSE 会占满同源 HTTP/1.1 连接，按需合流并保留原单域接口。
            if (c.req.query('scope') === 'all') {
                stops.push(
                    channelEvents.subscribe(publish('channel')),
                    automationEvents.subscribe(publish('automation'))
                );
            }
            const unsubscribe = () => stops.splice(0).forEach((stop) => stop());
            stream.onAbort(unsubscribe);
            log.info('会话事件 SSE 已连接');
            try {
                while (stops.length && !c.req.raw.signal.aborted) {
                    await stream.sleep(SSE_PING_MS);
                    if (!stops.length) break;
                    await stream.writeSSE({ event: 'ping', data: String(Date.now()) });
                }
            } finally {
                unsubscribe();
            }
        });
    });

    return router;
}
