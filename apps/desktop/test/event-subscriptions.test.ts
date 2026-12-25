import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { subscribeAutomationEvents } from '../src/services/automation';
import { subscribeChannelEvents } from '../src/services/channel';
import { subscribeSessionEvents } from '../src/services/session';

const settings = vi.hoisted(() => ({ headers: {} as Record<string, string> }));
vi.mock('@/utils/request', () => ({
    default: {},
    API_BASE_URL: 'http://127.0.0.1:1',
    authHeaders: () => settings.headers
}));

class FakeEventSource {
    static instances: FakeEventSource[] = [];
    listeners = new Map<string, EventListener>();
    onerror?: () => void;
    close = vi.fn();
    url: string;
    constructor(url: string) {
        this.url = url;
        FakeEventSource.instances.push(this);
    }
    addEventListener(name: string, callback: EventListener) {
        this.listeners.set(name, callback);
    }
    emit(name: string, data: string) {
        this.listeners.get(name)?.({ data } as unknown as Event);
    }
}
beforeEach(() => {
    settings.headers = {};
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
});
afterEach(() => {
    vi.unstubAllGlobals();
});
const cases = [
    { event: 'automation', path: '/api/session/events?scope=all', subscribe: subscribeAutomationEvents },
    { event: 'channel', path: '/api/session/events?scope=all', subscribe: subscribeChannelEvents },
    { event: 'session', path: '/api/session/events?scope=all', subscribe: subscribeSessionEvents }
];

describe.each(cases)('$event event subscription', ({ event, path, subscribe }) => {
    it('uses native EventSource without auth and delegates reconnect to the browser', () => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        const onEvent = vi.fn();
        const onError = vi.fn();
        const stop = subscribe(onEvent, onError);
        const source = FakeEventSource.instances[0];
        expect(source.url).toBe(`http://127.0.0.1:1${path}`);
        source.emit(event, '{"type":"probe"}');
        source.emit(event, 'malformed');
        source.emit('ping', '1');
        source.onerror?.();
        expect(onEvent.mock.calls).toEqual([[{ type: 'probe' }]]);
        expect(onError).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
        stop();
        expect(source.close).toHaveBeenCalledTimes(1);
    });

    it('carries auth in fetch and parses real chunked UTF-8 records while ignoring other events and bad JSON', async () => {
        settings.headers = { 'x-zhuixun-token': 'synthetic-test-token' };
        const data = new TextEncoder().encode(
            `event: ping\ndata: 1\n\nevent: ${event}\ndata: {"text":"中文"}\n\nevent: ${event}\ndata: malformed\n\nevent: ${event}\ndata: {"last":true}\n\n`
        );
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                for (const byte of data) controller.enqueue(new Uint8Array([byte]));
                controller.close();
            }
        });
        const fetch = vi.fn().mockResolvedValue(new Response(body));
        vi.stubGlobal('fetch', fetch);
        const onEvent = vi.fn();
        const onError = vi.fn();
        const stop = subscribe(onEvent, onError);
        await vi.waitFor(() => expect(onEvent).toHaveBeenCalledTimes(2));
        expect(onEvent.mock.calls).toEqual([[{ text: '中文' }], [{ last: true }]]);
        expect(FakeEventSource.instances).toHaveLength(0);
        expect(fetch).toHaveBeenCalledWith(`http://127.0.0.1:1${path}`, {
            headers: { Accept: 'text/event-stream', 'x-zhuixun-token': 'synthetic-test-token' },
            signal: expect.any(AbortSignal)
        });
        expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Event stream ended' }));
        stop();
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    });

    it('falls back without EventSource and reports fetch/stream failures to the caller', async () => {
        vi.stubGlobal('EventSource', undefined);
        const error = new Error('offline');
        const fetch = vi.fn().mockRejectedValue(error);
        vi.stubGlobal('fetch', fetch);
        const onError = vi.fn();
        const stop = subscribe(vi.fn(), onError);
        await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error));
        stop();
    });

    it('reports a body read failure without adding transport retries', async () => {
        settings.headers = { 'x-zhuixun-token': 'synthetic-test-token' };
        const error = new Error('stream failed');
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.error(error);
            }
        });
        const fetch = vi.fn().mockResolvedValue(new Response(body));
        vi.stubGlobal('fetch', fetch);
        const onError = vi.fn();
        const stop = subscribe(vi.fn(), onError);
        await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(error));
        expect(fetch).toHaveBeenCalledTimes(1);
        stop();
    });

    it('does not report intentional cancellation as a connection failure', async () => {
        settings.headers = { 'x-zhuixun-token': 'synthetic-test-token' };
        let rejected!: () => void;
        const cancelled = new Promise<void>((resolve) => {
            rejected = resolve;
        });
        vi.stubGlobal(
            'fetch',
            vi.fn(
                (_url: string, options: RequestInit) =>
                    new Promise((_resolve, reject) => {
                        options.signal!.addEventListener('abort', () => {
                            reject(new Error('aborted'));
                            rejected();
                        });
                    })
            )
        );
        const onError = vi.fn();
        const stop = subscribe(vi.fn(), onError);
        stop();
        await cancelled;
        await Promise.resolve();
        expect(onError).not.toHaveBeenCalled();
    });

    it('continues after a consumer throws until EOF', async () => {
        settings.headers = { 'x-zhuixun-token': 'synthetic-test-token' };
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(
                    new TextEncoder().encode(
                        `event: ${event}\ndata: {"first":true}\n\nevent: ${event}\ndata: {"second":true}\n\n`
                    )
                );
                controller.close();
            }
        });
        const fetch = vi.fn().mockResolvedValue(new Response(body));
        vi.stubGlobal('fetch', fetch);
        const onEvent = vi.fn().mockImplementationOnce(() => {
            throw new Error('consumer');
        });
        const onError = vi.fn();
        const stop = subscribe(onEvent, onError);
        await vi.waitFor(() => expect(onEvent).toHaveBeenCalledTimes(2));
        expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Event stream ended' }));
        stop();
    });
    it.each([
        { status: 503, message: 'Event stream HTTP 503' },
        { status: 204, message: 'Event stream has no body' }
    ])('reports HTTP $status as a disconnected stream', async ({ status, message }) => {
        settings.headers = { 'x-zhuixun-token': 'synthetic-test-token' };
        const body = status === 503 ? 'unavailable' : null;
        const response = new Response(body, { status });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
        const onError = vi.fn();
        const stop = subscribe(vi.fn(), onError);
        await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message })), {
            timeout: 200
        });
        if (body) expect(response.bodyUsed).toBe(true);
        stop();
    });
});

it('多域共享连接，按事件分发，最后一个消费者离开时才断开', () => {
    const channel = vi.fn();
    const session = vi.fn();
    const stopChannel = subscribeChannelEvents(channel);
    const stopSession = subscribeSessionEvents(session);
    const stopSecond = subscribeSessionEvents(vi.fn());
    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0];
    source.emit('session', '{}');
    expect(session).toHaveBeenCalledOnce();
    expect(channel).not.toHaveBeenCalled();
    stopSession();
    stopSecond();
    source.emit('session', '{}');
    source.emit('channel', '{}');
    expect(session).toHaveBeenCalledOnce();
    expect(channel).toHaveBeenCalledOnce();
    expect(source.close).not.toHaveBeenCalled();
    stopChannel();
    expect(source.close).toHaveBeenCalledOnce();
});

it('旧连接 503 响应体取消未完成时，新订阅独立接收事件', async () => {
    settings.headers = { 'x-zhuixun-token': 'synthetic-test-token' };
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
        release = resolve;
    });
    const cancel = vi.fn(() => pending);
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), { status: 503 }))
        .mockResolvedValueOnce(
            new Response(
                new ReadableStream({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode('event: channel\ndata: {"ok":true}\n\n'));
                    }
                })
            )
        );
    vi.stubGlobal('fetch', fetch);
    const oldError = vi.fn();
    const stop = subscribeSessionEvents(vi.fn(), oldError);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
    const receive = vi.fn();
    const error = vi.fn();
    const next = subscribeChannelEvents(receive, error);
    const direct = vi.fn();
    const stopDirect = subscribeChannelEvents(direct);
    release();
    try {
        await vi.waitFor(() => expect(oldError).toHaveBeenCalledOnce());
        expect(error).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(receive).toHaveBeenCalledWith({ ok: true }));
        expect(direct).toHaveBeenCalledOnce();
        expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
        stop();
        next();
        stopDirect();
    }
});
