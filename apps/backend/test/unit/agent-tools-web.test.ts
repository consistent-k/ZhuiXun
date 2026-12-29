import type { WebSettingsView } from '@zhuixun/shared';
import type { LanguageModelUsage } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { createModel } from '@/agent/model/provider';
import { WebReader } from '@/agent/tools/builtin/web-reader';
import { createWebTools } from '@/agent/tools/builtin/web-tools';
import { getWebSettings } from '@/config/settings-store';
import type { SkillRegistry } from '@/modules/skills';
import { fetchReadablePage, WebAccessError } from '@/platform/web';

vi.mock('@/config/settings-store', () => ({
    searchConfig: () => undefined,
    configuredSecrets: () => [],
    getWebSettings: vi.fn()
}));
vi.mock('@/platform/web', async () => {
    const { WebAccessError } = await import('@/platform/web/url-policy');
    return { WebAccessError, fetchReadablePage: vi.fn() };
});

const options = { toolCallId: 'web-call', messages: [], context: {} };
const settings: WebSettingsView = {
    enabled: true,
    fetchEnabled: true,
    proxyUrl: 'http://127.0.0.1:7890',
    requireApproval: 'never',
    allowedHosts: ['example.test'],
    blockedHosts: ['blocked.example.test'],
    timeoutMs: 100,
    maxBytes: 1024,
    maxChars: 3000
};
const page = {
    url: 'https://example.test/input',
    finalUrl: 'https://example.test/final',
    title: 'Synthetic document',
    contentType: 'text/markdown',
    content: 'Synthetic content',
    truncated: false,
    bytesRead: 128,
    fetchedAt: '2026-01-01T00:00:00.000Z'
};

beforeEach(() => {
    vi.mocked(getWebSettings)
        .mockReset()
        .mockReturnValue({ ...settings });
    vi.mocked(fetchReadablePage).mockReset().mockResolvedValue(page);
});

async function fetchTool(input: { url: string; maxChars?: number }) {
    return createWebTools().WebFetch.execute!(input, options);
}

describe('agent WebFetch tool execute', () => {
    it.each([
        [false, true],
        [true, false],
        [false, false]
    ])('enforces current enabled=%s fetchEnabled=%s settings before any transport', async (enabled, fetchEnabled) => {
        vi.mocked(getWebSettings).mockReturnValue({ ...settings, enabled, fetchEnabled });
        expect(await fetchTool({ url: page.url })).toEqual({
            ok: false,
            code: 'DISABLED',
            message: expect.stringContaining('设置 → Web 访问')
        });
        expect(fetchReadablePage).not.toHaveBeenCalled();
    });

    it('maps the full host/timeout/size policy and preserves the extracted page including truncation', async () => {
        expect(await fetchTool({ url: page.url })).toMatchObject({ ok: true, ...page });
        expect(fetchReadablePage).toHaveBeenCalledWith(page.url, {
            signal: expect.any(AbortSignal),
            allowedHosts: settings.allowedHosts,
            blockedHosts: settings.blockedHosts,
            proxyUrl: settings.proxyUrl,
            timeoutMs: settings.timeoutMs,
            maxBytes: settings.maxBytes,
            maxChars: Number.MAX_SAFE_INTEGER
        });
        expect(await fetchTool({ url: page.url, maxChars: 1000 })).toMatchObject({ ok: true, ...page });
        expect(fetchReadablePage).toHaveBeenLastCalledWith(
            page.url,
            expect.objectContaining({ maxChars: Number.MAX_SAFE_INTEGER })
        );
    });

    it('reads settings per execution, not at registration time', async () => {
        const tools = createWebTools();
        vi.mocked(getWebSettings).mockReturnValue({ ...settings, enabled: false });
        expect(await tools.WebFetch.execute!({ url: page.url }, options)).toMatchObject({ code: 'DISABLED' });
        expect(fetchReadablePage).not.toHaveBeenCalled();
        vi.mocked(getWebSettings).mockReturnValue(settings);
        expect(await tools.WebFetch.execute!({ url: page.url }, options)).toMatchObject({ ok: true });
    });

    it.each([
        new WebAccessError('BLOCKED_HOST', 'blocked host'),
        new WebAccessError('HTTP_ERROR', 'not found', 404),
        new WebAccessError('EMPTY_CONTENT', '没有可读正文'),
        new WebAccessError('NETWORK_ERROR', '响应解压失败')
    ])('preserves structured access error %s', async (error) => {
        vi.mocked(fetchReadablePage).mockRejectedValueOnce(error);
        expect(await fetchTool({ url: page.url })).toEqual({
            ok: false,
            code: error.code,
            message: error.message,
            ...(error.code === 'BLOCKED_HOST' ? { hint: expect.stringContaining('更改命令权限不会解除限制') } : {}),
            status: error.status
        });
    });

    it('explains the response byte limit without retrying or weakening the configured policy', async () => {
        vi.mocked(fetchReadablePage).mockRejectedValueOnce(new WebAccessError('TOO_LARGE', '响应超过上限'));
        const result = await fetchTool({ url: page.url, maxChars: 1000 });
        expect(result).toMatchObject({
            ok: false,
            code: 'TOO_LARGE',
            message: expect.stringContaining('设置 → Web 访问')
        });
        expect(result).toMatchObject({ message: expect.stringContaining('降低 maxChars 无法解决') });
        expect(fetchReadablePage).toHaveBeenCalledExactlyOnceWith(
            page.url,
            expect.objectContaining({ maxBytes: settings.maxBytes, maxChars: Number.MAX_SAFE_INTEGER })
        );
    });

    it.each([new Error('sensitive transport details'), 'non-error failure'])(
        'sanitizes unexpected error %s',
        async (error) => {
            vi.mocked(fetchReadablePage).mockRejectedValueOnce(error);
            expect(await fetchTool({ url: page.url })).toEqual({
                ok: false,
                code: 'NETWORK_ERROR',
                message: '抓取失败，请稍后重试或换一个地址。'
            });
        }
    );

    it('only registers WebFetch and validates URL/maxChars boundaries', () => {
        const tools = createWebTools();
        expect(Object.keys(tools)).toEqual(['WebFetch']);
        const schema = tools.WebFetch.inputSchema as z.ZodType;
        expect(schema.safeParse({ url: '' }).success).toBe(false);
        for (const maxChars of [999, 100001, 1000.5]) {
            expect(schema.safeParse({ url: page.url, maxChars }).success).toBe(false);
        }
        for (const maxChars of [undefined, 1000, 100000]) {
            expect(schema.safeParse({ url: page.url, maxChars }).success).toBe(true);
        }
    });
});

it('并发请求与定向读取共用正文，显式刷新重新下载', async () => {
    const run = createWebTools().WebFetch.execute!;
    await Promise.all([
        run({ url: page.url }, options),
        run({ url: page.url + '#section' }, options),
        run({ url: page.url, focus: '重点' }, options)
    ]);
    expect(fetchReadablePage).toHaveBeenCalledTimes(1);
    expect(await run({ url: page.url }, options)).toMatchObject({ cached: true });
    await run({ url: page.url, refresh: true }, options);
    expect(fetchReadablePage).toHaveBeenCalledTimes(2);
});

vi.mock('@/agent/model/provider', () => ({ createModel: vi.fn() }));
const config = {
    kind: 'openai-compatible' as const,
    baseURL: 'https://model.invalid',
    modelName: 'fake',
    apiKey: 'fake'
};
const usage = { inputTokens: 10, outputTokens: 2, totalTokens: 12 } as LanguageModelUsage;
function mockReader(quote: string, count = 1) {
    const model = new MockLanguageModelV4({
        doGenerate: async () => ({
            content: [
                {
                    type: 'text',
                    text: JSON.stringify({
                        answer: '答案',
                        evidence: quote ? Array.from({ length: count }, () => ({ claim: '主张', quote })) : [],
                        unverified: ['年份']
                    })
                }
            ],
            usage: {
                inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 8, text: 8, reasoning: 0 }
            },
            finishReason: { unified: 'stop', raw: undefined },
            warnings: []
        })
    });
    vi.mocked(createModel).mockReturnValue(model);
    return model;
}
it('独立阅读不传历史或工具，校验逐字证据，缓存不复用不同问题的答案', async () => {
    const model = mockReader('Synthetic');
    const reader = new WebReader(config);
    const run = createWebTools(false, 'isolated', reader).WebFetch.execute!;
    const input = { url: page.url, prompt: '问题', mode: 'extract' };
    const out = await run(input, { ...options, messages: [{ role: 'user', content: '私密历史' }] });
    expect(out).toMatchObject({
        answer: '答案',
        content: 'Synthetic',
        readerUsage: { inputTokens: 20, outputTokens: 8 }
    });
    expect(JSON.stringify(model.doGenerateCalls[0].prompt)).not.toContain('私密历史');
    expect(model.doGenerateCalls[0].tools ?? []).toHaveLength(0);
    expect(reader.drain(usage)).toMatchObject({ totalTokens: 40 });
    expect(reader.drain(usage)).toBe(usage);
    expect(await run(input, options)).toMatchObject({ answerReused: true });
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(reader.merge(usage)).toBe(usage);
    mockReader('网页没有这段话');
    const invalid = await run({ ...input, prompt: '另一个问题' }, options);
    expect(invalid).toMatchObject({ cached: true, content: page.content, fallback: expect.stringContaining('引文') });
    expect(invalid).not.toHaveProperty('answer');
    expect(reader.merge(usage).totalTokens).toBe(40);
    expect(fetchReadablePage).toHaveBeenCalledTimes(1);
});
it('按需阅读，自动跳过短页与 JSON，跨页、刷新、隔离策略和过期', async () => {
    const model = mockReader('Synthetic');
    const reader = new WebReader(config);
    const url = page.url,
        prompt = '问题';
    const run = createWebTools(false, 'pages', reader).WebFetch.execute!;
    await run({ url, prompt }, options);
    const content = 'Synthetic'.repeat(1000);
    vi.mocked(fetchReadablePage).mockResolvedValue({ ...page, content });
    vi.mocked(getWebSettings).mockReturnValue({ ...settings, maxChars: 5500 });
    expect(await run({ url, refresh: true, prompt }, options)).toMatchObject({ answer: '答案', nextOffset: 5500 });
    expect(
        await createWebTools(false, 'pages', reader).WebFetch.execute!({ url, offset: 5500, prompt }, options)
    ).toMatchObject({ cached: true, content: content.slice(5500) });
    await run({ url, mode: 'raw', prompt }, options);
    vi.mocked(fetchReadablePage).mockResolvedValue({ ...page, content, contentType: 'application/json' });
    await createWebTools(false, 'other', reader).WebFetch.execute!({ url, prompt }, options);
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(fetchReadablePage).toHaveBeenCalledTimes(3);
    vi.mocked(getWebSettings).mockReturnValue({ ...settings, blockedHosts: ['example.test'] });
    await run({ url }, options);
    expect(fetchReadablePage).toHaveBeenCalledTimes(4);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 16 * 60 * 1000);
    try {
        await run({ url }, options);
    } finally {
        clock.mockRestore();
    }
    expect(fetchReadablePage).toHaveBeenCalledTimes(5);
});
it('阅读预算不足时保留原文，禁止额外调用', async () => {
    const model = mockReader('Synthetic');
    const run = createWebTools(false, undefined, new WebReader(config, () => false)).WebFetch.execute!;
    expect(await run({ url: page.url, prompt: '问题', mode: 'extract' }, options)).toMatchObject({
        content: page.content,
        fallback: expect.stringContaining('预算')
    });
    expect(model.doGenerateCalls).toHaveLength(0);
});
it('定向抽取先定位再截断，不用无关段落冒充命中', async () => {
    const content = 'a'.repeat(5000) + '要点' + 'b'.repeat(5000);
    vi.mocked(fetchReadablePage).mockResolvedValue({ ...page, content });
    const run = createWebTools().WebFetch.execute!;
    expect(await run({ url: page.url, maxChars: 1000, focus: '要点' }, options)).toMatchObject({
        content: expect.stringContaining('要点'),
        truncated: true,
        offset: 4667,
        nextOffset: 5667
    });
    expect(await run({ url: page.url, focus: '无此内容' }, options)).toMatchObject({
        ok: false,
        code: 'EMPTY_CONTENT'
    });
});

it('取消一个消费者不影响共享抓取，失败不入缓存', async () => {
    let resolve!: (value: typeof page) => void;
    const promise = new Promise<typeof page>((done) => {
        resolve = done;
    });
    vi.mocked(fetchReadablePage).mockReturnValueOnce(promise);
    const run = createWebTools().WebFetch.execute!;
    const ctrl = new AbortController();
    const first = run({ url: page.url }, { ...options, abortSignal: ctrl.signal });
    const second = run({ url: page.url }, options);
    ctrl.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    resolve(page);
    expect(await second).toMatchObject({ ok: true });
    expect(fetchReadablePage).toHaveBeenCalledTimes(1);
    vi.mocked(fetchReadablePage).mockRejectedValueOnce(new WebAccessError('TIMEOUT', '超时'));
    expect(await run({ url: page.url, refresh: true }, options)).toMatchObject({ ok: false });
    expect(await run({ url: page.url }, options)).toMatchObject({ ok: true, cached: true });
    expect(fetchReadablePage).toHaveBeenCalledTimes(2);
});
it('子助手的独立阅读只计入对应运行，主会话不重复计费', async () => {
    const { createSubagentTools } = await import('@/agent/tools/delegation/subagent-tools');
    const parent = new WebReader(config);
    const web = createWebTools(false, 'child-reader', parent);
    const reader = mockReader('Synthetic');
    const usageStep = {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 2, text: 2, reasoning: 0 }
    };
    const child = new MockLanguageModelV4({
        doGenerate: [
            {
                content: [
                    {
                        type: 'tool-call',
                        toolName: 'WebFetch',
                        toolCallId: 'read',
                        input: JSON.stringify({ url: page.url, prompt: '核对', mode: 'extract' })
                    }
                ],
                usage: usageStep,
                finishReason: { unified: 'tool-calls', raw: undefined },
                warnings: []
            },
            {
                content: [
                    {
                        type: 'tool-call',
                        toolName: 'WebFetch',
                        toolCallId: 'repeat',
                        input: JSON.stringify({ url: page.url, prompt: '核对', mode: 'extract' })
                    }
                ],
                usage: usageStep,
                finishReason: { unified: 'tool-calls', raw: undefined },
                warnings: []
            },
            {
                content: [{ type: 'text', text: '核对完成' }],
                usage: usageStep,
                finishReason: { unified: 'stop', raw: undefined },
                warnings: []
            }
        ]
    });
    vi.mocked(createModel).mockReturnValueOnce(child);
    const tools = createSubagentTools({
        modelConfig: config,
        registry: {} as SkillRegistry,
        shellTools: {},
        extraTools: () => web,
        toolApproval: async () => 'approved' as const
    });
    const spawn = await tools.spawn_agent.execute!(
        {
            agents: [
                {
                    name: '核对',
                    instructions: '核对',
                    task: '核对网页',
                    capabilities: ['web'],
                    requiredTools: ['WebFetch']
                }
            ]
        },
        options
    );
    expect(spawn).toMatchObject({ accepted: 1 });
    const result = await tools.wait_agent.execute!({ all: true }, options);
    expect(reader.doGenerateCalls).toHaveLength(1);
    expect(result).toMatchObject({ results: [{ ok: true, tokens: 64, sources: [{ excerpt: 'Synthetic' }] }] });
    expect(parent.merge(usage)).toBe(usage);
    expect(child.doGenerateCalls[2].tools?.map((t) => t.name)).toEqual(['report_blocked']);
    expect(JSON.stringify(child.doGenerateCalls[2].prompt)).toContain('重复读取没有新证据');
});

it('最后一个消费者退出后中止共享抓取且不写缓存', async () => {
    let resolve!: (value: typeof page) => void;
    vi.mocked(fetchReadablePage).mockReturnValueOnce(
        new Promise((done) => {
            resolve = done;
        })
    );
    const run = createWebTools().WebFetch.execute!;
    const ctrl = new AbortController();
    const aborted = run({ url: page.url }, { ...options, abortSignal: ctrl.signal });
    ctrl.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.mocked(fetchReadablePage).mock.calls[0][1].signal?.aborted).toBe(true);
    resolve(page);
    expect(await run({ url: page.url }, options)).toMatchObject({ cached: false });
});

it('rejects challenges and empty search shells without caching them', async () => {
    const tool = createWebTools().WebFetch;
    vi.mocked(fetchReadablePage)
        .mockResolvedValueOnce({ ...page, title: 'Mojeek - Captcha', contentType: 'text/html' })
        .mockResolvedValueOnce({
            ...page,
            finalUrl: 'https://html.duckduckgo.com/html/',
            content: '[ DuckDuckGo ](/html/) ![](//example.test/pixel)'
        });
    for (const code of ['CHALLENGE', 'EMPTY_CONTENT'])
        expect(await tool.execute!({ url: page.url }, options)).toMatchObject({ ok: false, code });
    expect(await tool.execute!({ url: page.url }, options)).toMatchObject({ ok: true });
});
it('主会话缓存不能作为复核的新取证', async () => {
    const { reviewScope } = await import('@/agent/tools/builtin/web-reader');
    const fetch = createWebTools(false, 'session-review').WebFetch.execute!;
    await fetch({ url: page.url }, options);
    await fetch({ url: page.url }, options);
    expect(fetchReadablePage).toHaveBeenCalledTimes(1);
    const scoped = { ...options, [reviewScope]: 'review-1' };
    await fetch({ url: page.url }, scoped);
    expect(fetchReadablePage).toHaveBeenCalledTimes(2);
});

it('无证据保留未核实项，极短匹配不采信', async () => {
    for (const quote of ['', 'Synt']) {
        mockReader(quote);
        const out = await new WebReader(config).read('问题', page.content);
        expect(out).not.toHaveProperty('answer');
        expect(out).toHaveProperty('fallback');
        if (!quote) expect(out).toHaveProperty('unverified', ['年份']);
    }
});

it('刷新隔离在途抓取，旧响应与刷新失败不能覆盖成功缓存', async () => {
    const { pageLoader } = await import('@/agent/tools/builtin/web-pages');
    const load = pageLoader('refresh-generation');
    let finish!: (v: typeof page) => void;
    vi.mocked(fetchReadablePage)
        .mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                })
        )
        .mockResolvedValueOnce({ ...page, content: 'fresh' });
    const slow = load(page.url, settings);
    const fresh = load(page.url, settings, true);
    finish(page);
    await slow;
    expect((await fresh).content).toBe('fresh');
    vi.mocked(fetchReadablePage).mockRejectedValueOnce(Error('failed'));
    await expect(load(page.url, settings, true)).rejects.toThrow();
    expect(await load(page.url, settings)).toMatchObject({ content: 'fresh', cached: true });
});
it('主会话阅读失败后能继续取证，同时保留用量不完整状态', async () => {
    const reader = new WebReader(config);
    vi.mocked(createModel).mockImplementationOnce(() => {
        throw Error('network');
    });
    await reader.read('question', page.content);
    mockReader('Synthetic');
    expect(await reader.read('question', page.content)).toHaveProperty('evidence');
    expect(reader.merge(usage).totalTokens).toBeUndefined();
});

it('七条已核对证据保留前六条', async () => {
    mockReader('Synthetic', 7);
    expect(await new WebReader(config).read('问题', page.content)).toMatchObject({
        evidence: Array.from({ length: 6 }, () => ({ quote: 'Synthetic' }))
    });
});
