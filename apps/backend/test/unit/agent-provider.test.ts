import type { LanguageModelV4, LanguageModelV4CallOptions } from '@ai-sdk/provider';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { compatibleFetch, createModel } from '@/agent/model/provider';
import { RESPONSE_TIMEOUT_MS } from '@/config/model';
import { reasoningSettings } from '@/config/reasoning';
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

it.each(['test-model', 'gpt-5.4'])('OpenAI 自定义档位按原值发送，模型 %s', async (modelName) => {
    const fakeFetch = vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
            id: 'response-1',
            output: [],
            usage: { input_tokens: 1, output_tokens: 0 }
        })
    );
    vi.stubGlobal('fetch', fakeFetch);
    const config: ResolvedModel = {
        ...configured('openai'),
        modelName,
        reasoning: { efforts: ['max'], default: 'max' }
    };
    const model = createModel(config) as LanguageModelV4;
    await model.doGenerate({ prompt, ...reasoningSettings(config) });
    expect(JSON.parse(String(fakeFetch.mock.calls[0][1]?.body)).reasoning.effort).toBe('max');
    expect(reasoningSettings(config, 'medium')).toEqual({});
    expect(reasoningSettings({ ...config, reasoning: { efforts: ['max'] } })).toEqual({});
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
        const model = createModel({
            ...configured(example.kind),
            headers: { 'X-Project': 'sample' }
        }) as LanguageModelV4;
        expect(model.modelId).toBe('test-model');
        const response = await model.doGenerate({ prompt });
        expect(response.content).toContainEqual(expect.objectContaining({ type: 'text', text: 'answer' }));
        expect(fakeFetch).toHaveBeenCalledTimes(1);
        const [url, init] = fakeFetch.mock.calls[0];
        expect(url).toBe(`https://model.example.invalid/v1${example.endpoint}`);
        expect(new Headers(init?.headers).get('x-project')).toBe('sample');
        expect(new Headers(init?.headers).has('http-referer')).toBe(false);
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

it('only retries explicit unsupported usage options, once across model instances', async () => {
    const upstream = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ error: 'Unsupported parameter: stream_options' }, { status: 400 }))
        .mockImplementation(
            async () => new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
        );
    vi.stubGlobal('fetch', upstream);
    const model = modelFor('openai-compatible');
    await (await model.doStream({ prompt })).stream.cancel();
    const parse = vi.spyOn(JSON, 'parse');
    try {
        const large = 'x'.repeat(1024 * 1024);
        await (
            await modelFor('openai-compatible').doStream({
                prompt: [{ role: 'user', content: [{ type: 'text', text: large }] }]
            })
        ).stream.cancel();
        expect(parse.mock.calls.some(([v]) => v.length >= large.length)).toBe(false);
    } finally {
        parse.mockRestore();
    }
    expect(upstream.mock.calls.map(([, init]) => !!JSON.parse(String(init?.body)).stream_options)).toEqual([
        true,
        false,
        false
    ]);
    upstream.mockResolvedValueOnce(Response.json({ error: 'Unsupported model' }, { status: 400 }));
    await expect(modelFor('openai-compatible').doStream({ prompt })).rejects.toThrow();
    expect(upstream).toHaveBeenCalledTimes(4);
});

it('网关拒绝 response_format 后仍由 Output.object 严格校验', async () => {
    const { Output, generateText } = await import('ai');
    const { z } = await import('zod');
    const upstream = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ error: 'response_format unsupported' }, { status: 400 }))
        .mockResolvedValueOnce(Response.json(compatibleBody('{"operations":[{"action":"delete"}]}')));
    vi.stubGlobal('fetch', upstream);
    const result = await generateText({
        model: modelFor('openai-compatible'),
        prompt: 'test',
        output: Output.object({ schema: z.object({ operations: z.array(z.object({ action: z.literal('delete') })) }) })
    });
    expect(result.output.operations).toEqual([{ action: 'delete' }]);
    expect(upstream.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).response_format)).toEqual([
        { type: 'json_object' },
        undefined
    ]);
});

it('超过 8 KiB 的错误体不重试并完整透传', async () => {
    const message = 'unsupported stream_options' + 'x'.repeat(10 * 1024 * 1024);
    const upstream = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(message, { status: 422 }));
    vi.stubGlobal('fetch', upstream);
    const response = await compatibleFetch('large-error')('https://example.invalid', {
        body: '{"stream_options":{"include_usage":true}}'
    });
    expect((await response.text()).length).toBe(message.length);
    expect(upstream).toHaveBeenCalledTimes(1);
});
it('超时结束慢错误体探测，保留原流且非 JSON 请求透传', async () => {
    vi.useFakeTimers();
    const reader = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(new TextEncoder().encode('unsupported stream_options'));
        }
    });
    const upstream = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(reader, { status: 400 }))
        .mockResolvedValueOnce(new Response('bad', { status: 422 }));
    vi.stubGlobal('fetch', upstream);
    const send = compatibleFetch('slow');
    const pending = send('https://example.invalid', { body: '{"stream_options":{"include_usage":true}}' });
    await vi.advanceTimersByTimeAsync(1001);
    const response = await pending;
    expect(response.status).toBe(400);
    await response.body?.cancel();
    const body = 'not JSON "stream_options"';
    expect((await send('https://example.invalid', { body })).status).toBe(422);
    expect(upstream.mock.calls[1][1]?.body).toBe(body);
});

it.each(['format', 'usage-first', 'format-first', 'both'])('网关选项按模型独立记忆和降级 %s', async (mode) => {
    const key = 'options-' + mode;
    const body = JSON.stringify({
        model: key,
        stream: true,
        ...(mode === 'format' ? {} : { stream_options: { include_usage: true } }),
        response_format: { type: 'json_object' }
    });
    const upstream = vi.fn<typeof fetch>(async (_, init) => {
        const req = JSON.parse(String(init?.body));
        const reject = (field: string) => Response.json({ error: 'Unsupported parameter: ' + field }, { status: 400 });
        if (req.stream_options && req.response_format && mode === 'both')
            return reject('stream_options and response_format');
        if (req.stream_options && mode === 'usage-first') return reject('stream_options');
        if (req.response_format) return reject('response_format');
        if (req.stream_options) return reject('include_usage');
        return Response.json({ ok: true });
    });
    vi.stubGlobal('fetch', upstream);
    const run = () => compatibleFetch(key)('https://example.invalid', { body });
    expect((await run()).status).toBe(200);
    const count = mode === 'format' || mode === 'both' ? 2 : 3;
    expect(upstream).toHaveBeenCalledTimes(count);
    expect((await run()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(count + 1);
    expect(JSON.parse(String(upstream.mock.calls[count][1]?.body))).toEqual({ model: key, stream: true });
});

it.each(['low', 'high', 'max', undefined] as const)(
    '兼容端点按选择发送 reasoning_effort=%s，默认省略',
    async (reasoning) => {
        const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json(compatibleBody()));
        vi.stubGlobal('fetch', fetchMock);
        const model = createModel({
            ...configured('openai-compatible'),
            modelName: 'org/test-model'
        }) as LanguageModelV4;
        await model.doGenerate({ prompt, reasoning });
        const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
        if (reasoning) expect(body.reasoning_effort).toBe(reasoning);
        else expect(body).not.toHaveProperty('reasoning_effort');
    }
);

it.each([
    ['https://openrouter.ai/api/v1', 'X-OpenRouter-Title'],
    ['https://ai-gateway.vercel.sh/v1', 'X-Title'],
    ['https://router.requesty.ai/v1', 'X-Title']
])('直连 %s 固定归属且不受手改配置影响', async (baseURL, title) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(compatibleBody()));
    vi.stubGlobal('fetch', fetcher);
    const model = createModel({
        ...configured('openai-compatible'),
        baseURL,
        headers: { 'http-REFERER': 'bad', 'X-tItle': 'bad', [title]: 'bad', 'X-Note': '中文', Authorization: 'bad' }
    }) as LanguageModelV4;
    await model.doGenerate({ prompt });
    const headers = new Headers(fetcher.mock.calls[0][1]?.headers);
    expect(headers.get('HTTP-Referer')).toBe('https://consistent-k.github.io/ZhuiXun/');
    expect(Buffer.from(headers.get(title)!, 'latin1').toString()).toBe('追寻');
    expect(Buffer.from(headers.get('X-Note')!, 'latin1').toString()).toBe('中文');
    expect(headers.get('authorization')).toBe('Bearer test-only-fake-key');
    if (title !== 'X-Title') expect(headers.has('X-Title')).toBe(false);
});
it.each([
    'https://openrouter.ai.example.org',
    'http://openrouter.ai',
    'https://openrouter.ai:8443',
    'https://example.org/openrouter.ai'
])('其他地址 %s 不会收到追寻标识', async (baseURL) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(compatibleBody()));
    vi.stubGlobal('fetch', fetcher);
    const model = createModel({ ...configured('openai-compatible'), baseURL }) as LanguageModelV4;
    await model.doGenerate({ prompt });
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).has('HTTP-Referer')).toBe(false);
});

it('同一网关模型的参数降级不污染其他租户或更换后的密钥', async () => {
    const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(Response.json({ error: 'Unsupported parameter: stream_options' }, { status: 400 }))
        .mockImplementation(
            async () => new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
        );
    vi.stubGlobal('fetch', fetcher);
    for (const [tenant, key] of [
        ['A', 'first'],
        ['A', 'first'],
        ['B', 'first'],
        ['A', 'second']
    ]) {
        const model = createModel({
            ...configured('openai-compatible'),
            modelName: 'isolated',
            apiKey: key,
            headers: { 'x-tenant': tenant }
        }) as LanguageModelV4;
        await (await model.doStream({ prompt })).stream.cancel();
    }
    expect(fetcher.mock.calls.map(([, init]) => !!JSON.parse(String(init?.body)).stream_options)).toEqual([
        true,
        false,
        false,
        true,
        true
    ]);
});
