import { expect, it, vi } from 'vitest';

import { createSessionRouter } from '@/http/routes/session';

const bus = vi.hoisted(() => {
    const stop = vi.fn();
    const subscribe = (send: (payload: unknown) => void) => {
        send({ type: 'probe' });
        return stop;
    };
    return { subscribe, stop };
});
vi.mock('@/modules/chat', () => ({ subscribeSessionEvents: bus.subscribe }));
vi.mock('@/modules/automation', () => ({ automationEvents: bus }));
vi.mock('@/modules/channels', () => ({ channelEvents: bus }));

it.each([
    { query: '', names: ['session'] },
    { query: '?scope=all', names: ['session', 'channel', 'automation'] }
])('事件流 $query 按域分发并随断开取消全部订阅', async ({ query, names }) => {
    bus.stop.mockClear();
    const response = await createSessionRouter().request('/api/session/events' + query);
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    try {
        while (text.split('\n\n').length <= names.length) {
            const chunk = await reader.read();
            if (chunk.done) break;
            text += decoder.decode(chunk.value);
        }
        expect(text.match(/^event: .+$/gm)).toEqual(names.map((name) => 'event: ' + name));
    } finally {
        await reader.cancel();
    }
    await vi.waitFor(() => expect(bus.stop).toHaveBeenCalledTimes(names.length));
});
