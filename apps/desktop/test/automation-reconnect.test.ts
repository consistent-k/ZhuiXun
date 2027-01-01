import { it, expect, vi } from 'vitest';

const list = vi.hoisted(() => vi.fn().mockResolvedValue({ code: 0, data: [] }));
vi.mock('@/utils/request', () => ({
    default: { get: list },
    authHeaders: () => ({ token: 'x' }),
    API_BASE_URL: 'http://nohost'
}));
vi.mock('@/services', async () => import('@/services/automation'));
import { subscribeAutomationEvents as sub } from '@/services/automation';
import { useAutomationStore as store } from '@/stores/automationStore';
it('鉴权事件流恢复后原列表继续刷新', async () => {
    const tx = new TransformStream();
    const writer = tx.writable.getWriter();
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(new Response(tx.readable));
    vi.stubGlobal('fetch', fetch);
    const calls = vi.fn();
    const off = store.getState().subscribe();
    await Promise.resolve();
    await Promise.resolve();
    const globalOff = sub(calls);
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));
    await writer.write(new TextEncoder().encode('event: automation\ndata: {"type":"settle"}\n\n'));
    await new Promise((r) => setImmediate(r));
    off();
    globalOff();
    expect(calls).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
    expect(list).toHaveBeenCalledTimes(2);
});

it('无新订阅者时连续断线共用一次重试，全部卸载后取消重试', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const first = sub(vi.fn());
    const second = sub(vi.fn());
    try {
        await vi.advanceTimersByTimeAsync(3000);
        expect(fetch).toHaveBeenCalledTimes(2);
        first();
        await vi.advanceTimersByTimeAsync(3000);
        expect(fetch).toHaveBeenCalledTimes(3);
        second();
        await vi.advanceTimersByTimeAsync(6000);
        expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
        first();
        second();
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
