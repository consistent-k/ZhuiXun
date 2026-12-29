import type { LanguageModelV4, LanguageModelV4CallOptions } from '@ai-sdk/provider';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createModel } from '@/agent/model/provider';
import { RESPONSE_TIMEOUT_MS } from '@/config/model';
import type { ResolvedModel } from '@/config/types';

const prompt: LanguageModelV4CallOptions['prompt'] = [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }];
const configured = (kind: ResolvedModel['kind']): ResolvedModel => ({
    kind,
    baseURL: 'https://model.example.invalid/v1',
    apiKey: 'test-only-fake-key',
    modelName: 'test-model'
});
const modelFor = (kind: ResolvedModel['kind']) => createModel(configured(kind)) as LanguageModelV4;
const compatibleBody = (content = 'answer') => ({
    id: 'response-1',
    model: 'test-model',
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 }
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('agent model provider SDK boundaries', () => {
    it.each([
        {
            kind: 'openai' as const,
            endpoint: '/responses',
            response: {
                id: 'response-1',
                output: [
                    {
                        type: 'message',
                        role: 'assistant',
                        id: 'message-1',
                        content: [{ type: 'output_text', text: 'answer', annotations: [] }]
                    }
                ],
                usage: { input_tokens: 3, output_tokens: 2 }
            },
            authHeader: 'authorization',
            authValue: 'Bearer test-only-fake-key'
        },
        {
            kind: 'anthropic' as const,
            endpoint: '/messages',
            response: {
                id: 'response-1',
                type: 'message',
                role: 'assistant',
                model: 'test-model',
                content: [{ type: 'text', text: 'answer' }],
                stop_reason: 'end_turn',
                usage: { input_tokens: 3, output_tokens: 2 }
            },
            authHeader: 'x-api-key',
            authValue: 'test-only-fake-key'
        },
        {
            kind: 'google' as const,
            endpoint: '/models/test-model:generateContent',
            response: {
                candidates: [
                    {
                        content: { role: 'model', parts: [{ text: 'answer' }] },
                        finishReason: 'STOP',
                        index: 0
                    }
                ],
                usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 }
            },
            authHeader: 'x-goog-api-key',
            authValue: 'test-only-fake-key'
        },
        {
            kind: 'openai-compatible' as const,
            endpoint: '/chat/completions',
            response: compatibleBody(),
            authHeader: 'authorization',
            authValue: 'Bearer test-only-fake-key'
        }
    ])('constructs $kind with the configured URL/key/model and executes its actual SDK', async (example) => {
        const fakeFetch = vi.fn<typeof fetch>().mockResolvedValue(Response.json(example.response));
        vi.stubGlobal('fetch', fakeFetch);
        const model = modelFor(example.kind);
        expect(model.modelId).toBe('test-model');
        const response = await model.doGenerate({ prompt });
        expect(response.content).toContainEqual(expect.objectContaining({ type: 'text', text: 'answer' }));
        expect(fakeFetch).toHaveBeenCalledTimes(1);
        const [url, init] = fakeFetch.mock.calls[0];
        expect(url).toBe(`https://model.example.invalid/v1${example.endpoint}`);
        expect(new Headers(init?.headers).get(example.authHeader)).toBe(example.authValue);
        // Google 用 contents 承载对话，OpenAI/兼容端点用 messages，Responses 用 input
        const body = JSON.parse(init?.body as string);
        // Google 把模型名放在 URL 路径（/models/<id>:generateContent），其余端点放在 body
        if (body.model !== undefined) expect(body.model).toBe('test-model');
        expect(body.messages ?? body.input ?? body.contents).toEqual(
            expect.arrayContaining([expect.objectContaining({ role: 'user' })])
        );
        expect(init?.signal).toBeInstanceOf(AbortSignal);
    });

    it('extracts compatible-provider think tags using actual reasoning middleware', async () => {
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>().mockResolvedValue(Response.json(compatibleBody('<think>reason</think>answer')))
        );
        const result = await modelFor('openai-compatible').doGenerate({ prompt });
        expect(result.content).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ type: 'reasoning', text: 'reason' }),
                expect.objectContaining({ type: 'text', text: 'answer' })
            ])
        );
        expect(
            result.content
                .filter((part) => part.type === 'text')
                .map((part) => part.text)
                .join('')
        ).not.toContain('<think>');
    });

    it('rejects unsupported provider kinds rather than silently selecting an SDK', () => {
        expect(() => createModel({ ...configured('openai'), kind: 'unsupported' } as unknown as ResolvedModel)).toThrow(
            'Unsupported provider kind: unsupported'
        );
    });

    it('aborts only the pre-response-header phase and cleans up its timeout on failure', async () => {
        vi.useFakeTimers();
        let observed: AbortSignal | null | undefined;
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>((_input, init) => {
                observed = init?.signal;
                return new Promise((_resolve, reject) =>
                    observed!.addEventListener('abort', () => reject(observed!.reason))
                );
            })
        );
        const pending = modelFor('openai').doGenerate({ prompt });
        const rejected = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
        await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS - 1);
        expect(observed?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await rejected;
        expect(observed?.reason.message).toContain('模型响应超时');
        expect(vi.getTimerCount()).toBe(0);
    });

    it('merges caller cancellation and cleans timeout when fetch fails before headers', async () => {
        vi.useFakeTimers();
        const controller = new AbortController();
        let observed: AbortSignal | null | undefined;
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>((_input, init) => {
                observed = init?.signal;
                return new Promise((_resolve, reject) =>
                    observed!.addEventListener('abort', () => reject(observed!.reason))
                );
            })
        );
        const reason = new DOMException('user stopped', 'AbortError');
        const pending = modelFor('openai').doGenerate({ prompt, abortSignal: controller.signal });
        const rejected = expect(pending).rejects.toBe(reason);
        await vi.advanceTimersByTimeAsync(0);
        expect(observed).not.toBe(controller.signal);
        controller.abort(reason);
        await rejected;
        expect(observed?.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('aborts a stalled body after the last chunk', async () => {
        vi.useFakeTimers();
        let upstreamSignal: AbortSignal | null | undefined;
        let bodyController: ReadableStreamDefaultController<Uint8Array> | undefined;
        const body = new ReadableStream<Uint8Array>({
            start: (controller) => {
                bodyController = controller;
            }
        });
        vi.stubGlobal(
            'fetch',
            vi.fn<typeof fetch>(async (_input, init) => {
                upstreamSignal = init?.signal;
                return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
            })
        );
        const controller = new AbortController();
        const result = await modelFor('openai-compatible').doStream({ prompt, abortSignal: controller.signal });
        bodyController!.enqueue(new TextEncoder().encode(': keepalive\n\n'));
        const draining = result.stream.pipeTo(new WritableStream()).catch(() => undefined);
        await vi.advanceTimersByTimeAsync(RESPONSE_TIMEOUT_MS * 2);
        expect(upstreamSignal?.aborted).toBe(true);
        expect(upstreamSignal?.reason.name).toBe('TimeoutError');
        await draining;
    });

    it('cleans the timeout when an immediate transport rejection is propagated', async () => {
        vi.useFakeTimers();
        const failure = new Error('offline fake');
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(failure));
        await expect(modelFor('openai-compatible').doGenerate({ prompt })).rejects.toBe(failure);
        expect(vi.getTimerCount()).toBe(0);
    });
});

it('超时包装保留响应来源并去掉解码前长度和编码', async () => {
    const { createTimeoutFetch } = await import('@/agent/model/provider');
    const upstream = Object.defineProperties(
        new Response('ok', { headers: { 'content-length': '222', 'content-encoding': 'gzip' } }),
        { url: { value: 'https://example.invalid' }, redirected: { value: true }, type: { value: 'cors' } }
    );
    vi.stubGlobal('fetch', async () => upstream);
    const r = await createTimeoutFetch(1000)('https://example.invalid');
    expect([r.url, r.redirected, r.type]).toEqual([upstream.url, true, 'cors']);
    expect(r.headers.has('content-length')).toBe(false);
    expect(r.headers.has('content-encoding')).toBe(false);
    expect(await r.text()).toBe('ok');
});

it.each([
    ['https://openrouter.ai/api/v1', undefined, undefined],
    ['https://openrouter.ai/api/v1/', 'none', 'none'],
    ['https://model.example.invalid/v1', undefined, undefined]
])('兼容端点仅透传显式指定的推理强度 %s %s', async (baseURL, effort, expected) => {
    const fake = vi.fn<typeof fetch>(async () => Response.json(compatibleBody()));
    vi.stubGlobal('fetch', fake);
    const model = createModel({
        ...configured('openai-compatible'),
        baseURL: baseURL!,
        modelName: 'openrouter/free'
    }) as LanguageModelV4;
    await model.doGenerate({
        prompt,
        providerOptions: effort ? { openaiCompatible: { reasoning: { effort } } } : undefined
    });
    expect(JSON.parse(fake.mock.calls[0][1]?.body as string).reasoning?.effort).toBe(expected);
});

it('本机免密模型不携带 Authorization 且禁止转发对话正文', async () => {
    const fake = vi.fn<typeof fetch>(async () => Response.json(compatibleBody()));
    vi.stubGlobal('fetch', fake);
    const model = createModel({
        ...configured('openai-compatible'),
        baseURL: 'http://127.0.0.1:11434/v1',
        apiKey: ''
    }) as LanguageModelV4;
    await model.doGenerate({ prompt });
    const [url, options] = fake.mock.calls[0];
    expect(String(url)).toBe('http://127.0.0.1:11434/v1/chat/completions');
    expect(options?.redirect).toBe('error');
    expect(new Headers(options?.headers).has('authorization')).toBe(false);
});

it('requests streaming usage from compatible providers', async () => {
    const upstream = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', upstream);
    const result = await modelFor('openai-compatible').doStream({ prompt });
    await result.stream.cancel();
    expect(JSON.parse(String(upstream.mock.calls[0][1]?.body)).stream_options).toMatchObject({ include_usage: true });
});

it('only retries explicit unsupported usage options, once per model instance', async () => {
    const upstream = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ error: 'Unsupported parameter: stream_options' }, { status: 400 }))
        .mockImplementation(
            async () => new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
        );
    vi.stubGlobal('fetch', upstream);
    const model = modelFor('openai-compatible');
    for (let i = 0; i < 2; i++) await (await model.doStream({ prompt })).stream.cancel();
    expect(upstream.mock.calls.map(([, init]) => !!JSON.parse(String(init?.body)).stream_options)).toEqual([
        true,
        false,
        false
    ]);
    upstream.mockResolvedValueOnce(Response.json({ error: 'Unsupported model' }, { status: 400 }));
    await expect(modelFor('openai-compatible').doStream({ prompt })).rejects.toThrow();
    expect(upstream).toHaveBeenCalledTimes(4);
});
