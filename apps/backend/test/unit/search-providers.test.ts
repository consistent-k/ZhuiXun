import type { SearchKind } from '@zhuixun/shared';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';

import { runProvider } from '@/agent/tools/builtin/search-providers';
import { searchTools, runSearch, rank, resolveSearchApproval } from '@/agent/tools/builtin/web-search';
import { normalizeSearch, type Provider } from '@/config/search';
import { searchConfig, saveSearchSettings, updateWebSettings } from '@/config/settings-store';
import { buildToolApproval } from '@/modules/chat/agents/assembly/approval';
import { flushPermissionAudit } from '@/modules/permission/policy';
import { flushWebAudit } from '@/platform/web/audit';
import { requestUrl, type RawResponse } from '@/platform/web/fetcher';
import { WebAccessError } from '@/platform/web/url-policy';
vi.mock('@/platform/web/fetcher', () => ({ requestUrl: vi.fn() }));
const transport = vi.mocked(requestUrl);
const key = 'fake-secret-key';
const link = 'https://example.org/a';
const q = { query: 'open test & sample', limit: 3 };
const result = (data: unknown) => ({ status: 200, body: Buffer.from(JSON.stringify(data)) }) as RawResponse;
const reply = result({ results: [{ url: link, title: 'page', content: 'snippet' }] });
const mapping = {
    method: 'POST' as const,
    auth: 'x-api-key' as const,
    queryField: 'keyword',
    resultsPath: 'data.items',
    title: 'name',
    url: 'link',
    snippet: 'summary'
};
function provider(kind: SearchKind, id: string = kind): Provider {
    return {
        id,
        kind,
        name: id,
        apiKey: key,
        enabled: true,
        endpoint: 'https://search.example.org/search',
        ...(kind === 'custom' ? { mapping } : {})
    };
}
function config(strategy = 'single', providers = [provider('searxng')]) {
    return { strategy, providers, defaultId: providers[0].id, enabled: true, limit: 5 };
}
beforeEach(() => {
    transport.mockReset().mockResolvedValue(reply);
    updateWebSettings({
        enabled: true,
        fetchEnabled: true,
        requireApproval: 'never',
        allowedHosts: [],
        blockedHosts: []
    });
    saveSearchSettings(config());
});
it.each(['searxng', 'brave', 'exa', 'tavily', 'zhipu', 'custom'] as const)('协议、密钥和解析 %s', async (kind) => {
    const p = normalizeSearch(config('single', [provider(kind)])).providers[0];
    const fixture = {
        searxng: { results: [{ url: link, content: 'snippet' }] },
        tavily: { results: [{ url: link, content: 'snippet' }] },
        brave: { web: { results: [{ url: link, description: '<strong>snippet</strong>' }] } },
        exa: { results: [{ url: link, highlights: ['snippet'] }] },
        zhipu: { search_result: [{ link, content: 'snippet' }] },
        custom: { data: { items: [{ link, summary: 'snippet' }] } }
    };
    transport.mockResolvedValue(result(fixture[kind]));
    expect(await runProvider(p, q)).toMatchObject({ hits: [{ url: link, snippet: 'snippet', providers: [kind] }] });
    const [url, policy] = transport.mock.calls[0];
    expect(url).not.toContain(key);
    expect(new URL(url).origin).toBe(new URL(p.endpoint).origin);
    const h = policy.api!.headers;
    if (kind === 'searxng') expect(h).toEqual({});
    else if (kind === 'brave') expect(h['X-Subscription-Token']).toBe(key);
    else if (kind === 'exa' || kind === 'custom') expect(h['x-api-key']).toBe(key);
    else expect(h.Authorization).toBe('Bearer ' + key);
    if (['searxng', 'brave'].includes(kind)) expect(new URL(url).searchParams.get('q')).toBe(q.query);
    else
        expect(
            JSON.parse(policy.api!.body!)[kind === 'zhipu' ? 'search_query' : kind === 'custom' ? 'keyword' : 'query']
        ).toBe(q.query);
});
it('拒绝任意映射原型、带凭据的地址、重复编号和未授权沿用密钥', () => {
    const p = provider('custom');
    const old = normalizeSearch(config('single', [p]));
    expect(() =>
        normalizeSearch(config('single', [{ ...p, apiKey: '', endpoint: 'https://other.example.org/' }]), old)
    ).toThrow();
    expect(() =>
        normalizeSearch(config('single', [{ ...p, mapping: { ...mapping, url: '__proto__.url' } }]))
    ).toThrow();
    expect(() => normalizeSearch(config('single', [{ ...p, endpoint: 'https://user:secret@example.org' }]))).toThrow();
    expect(() => normalizeSearch(config('single', [p, p]))).toThrow();
});
it('默认只查一个，缓存按会话和配置隔离，域名过滤匹配子域而非相似后缀', async () => {
    saveSearchSettings(config('single', [provider('searxng'), provider('tavily')]));
    transport.mockResolvedValue(
        result({
            results: [
                { url: 'https://notexample.org/' },
                { url: 'javascript:void(0)' },
                { url: link + '#a' },
                { url: link }
            ]
        })
    );
    const search = (id: string) => runSearch(searchConfig()!, { ...q, includeDomains: ['example.org'] }, id);
    expect(await search('one')).toMatchObject({ results: [{ url: link }] });
    expect(await search('one')).toMatchObject({ cached: true });
    await search('two');
    saveSearchSettings(config());
    await search('one');
    expect(transport).toHaveBeenCalledTimes(3);
});
it('目标不可用时尝试独立校验的备用服务，无筛选空结果不触发', async () => {
    saveSearchSettings(config('fallback', [provider('searxng'), provider('tavily')]));
    transport.mockRejectedValueOnce(new WebAccessError('HTTP_ERROR', 'error', 503));
    expect(await runSearch(searchConfig()!, q, 'a')).toMatchObject({
        ok: true,
        results: [{ providers: ['tavily'] }],
        errors: [{ provider: 'searxng' }]
    });
    transport.mockResolvedValueOnce(result({ results: [] }));
    expect(await runSearch(searchConfig()!, q, 'b')).toMatchObject({ ok: true, results: [] });
    transport.mockRejectedValueOnce(new WebAccessError('BLOCKED_HOST', 'blocked'));
    expect(await runSearch(searchConfig()!, q, 'c')).toMatchObject({ ok: true, results: [{ providers: ['tavily'] }] });
    expect(transport).toHaveBeenCalledTimes(5);
});
it('并行按排名融合，单个引擎失败保留结果，不回传错误细节', async () => {
    saveSearchSettings(config('parallel', [provider('searxng'), provider('tavily'), provider('brave')]));
    transport
        .mockResolvedValueOnce(result({ results: [{ url: 'https://other.org/' }, { url: link }] }))
        .mockResolvedValueOnce(reply)
        .mockRejectedValueOnce(Error(key));
    const out = await runSearch(searchConfig()!, q, 'parallel');
    expect(out).toMatchObject({
        ok: true,
        results: [{ url: link, providers: ['searxng', 'tavily'] }, { url: 'https://other.org/' }],
        errors: [{ provider: 'brave' }]
    });
    expect(JSON.stringify(out)).not.toContain(key);
});
it('审批显示全部目标域名，配置变化后旧凭据无效，正常批准可执行一次', async () => {
    saveSearchSettings(config('parallel', [provider('searxng'), provider('tavily')]));
    updateWebSettings({ requireApproval: 'always' });
    const approve = buildToolApproval('session');
    const toolCall = { toolName: 'WebSearch', toolCallId: 'search', input: q };
    const opts = { toolCallId: 'search', context: {}, messages: [] };
    expect(await approve({ toolCall })).toMatchObject({
        type: 'user-approval',
        reason: expect.stringContaining('api.tavily.com')
    });
    saveSearchSettings(config());
    const run = searchTools('session').WebSearch.execute!;
    expect(await run(q, opts)).toMatchObject({ ok: false });
    expect(transport).not.toHaveBeenCalled();
    await approve({ toolCall });
    expect(await run(q, opts)).toMatchObject({ ok: false });
    resolveSearchApproval('session', 'search', q, true)?.();
    expect(await run(q, opts)).toMatchObject({ ok: true });
    expect(await run(q, opts)).toMatchObject({ ok: false });
    expect(transport).toHaveBeenCalledTimes(1);
});

it('同名调用并发审批按参数绑定，禁止用批准的编号替换查询', async () => {
    const approve = buildToolApproval('same');
    const toolCall = { toolName: 'WebSearch', toolCallId: 'call_0', input: q };
    const opts = { toolCallId: 'call_0', context: {}, messages: [] };
    const run = searchTools('same').WebSearch.execute!;
    await Promise.all([approve({ toolCall }), approve({ toolCall })]);
    expect(await run({ ...q, query: '另一条' }, opts)).toMatchObject({ ok: false });
    expect(await run(q, opts)).toMatchObject({ ok: true });
    expect(await run(q, opts)).toMatchObject({ ok: true });
    expect(await run(q, opts)).toMatchObject({ ok: false });
});

it('拒绝静态不可访问的搜索地址和重复计费项', () => {
    for (const endpoint of ['https://example.org:8443', 'https://127.0.0.1', 'https://x.local'])
        expect(() => normalizeSearch(config('single', [{ ...provider('searxng'), endpoint }]))).toThrow();
    const first = provider('brave'),
        second = provider('brave', 'other');
    expect(() => normalizeSearch(config('parallel', [first, second]))).toThrow();
    expect(() => normalizeSearch(config('parallel', [first, { ...second, apiKey: 'different' }]))).not.toThrow();
});
it('域外结果可切换，真空不缓存', async () => {
    saveSearchSettings(config('fallback', [provider('searxng'), provider('tavily')]));
    transport.mockResolvedValueOnce(result({ results: [{ url: 'https://other.org' }] }));
    expect(await runSearch(searchConfig()!, { ...q, includeDomains: ['example.org'] }, 'filter')).toMatchObject({
        results: [{ url: link }]
    });
    transport.mockResolvedValueOnce(result({ results: [] }));
    expect(await runSearch(searchConfig()!, q, 'empty')).toMatchObject({ results: [] });
    expect(await runSearch(searchConfig()!, q, 'empty')).toMatchObject({ results: [{ url: link }] });
    expect(transport).toHaveBeenCalledTimes(4);
});
it('关闭读取时仍可单独搜索', async () => {
    updateWebSettings({ fetchEnabled: false });
    expect(await runSearch(searchConfig()!, q, 'only')).toMatchObject({ ok: true });
});

afterEach(async () => {
    await Promise.all([flushPermissionAudit(), flushWebAudit()]);
});

it('去跟踪参数后补全字段，保留不同文章 ID', () => {
    const a = { url: link + '?id=1&utm_source=a', title: '', snippet: '', providers: ['a'] },
        b = { url: link + '?id=1', title: 'page', snippet: 'text', publishedAt: 'today', providers: ['b'] };
    expect(rank([[a], [b, { ...b, url: link + '?id=2' }]], 5)).toMatchObject([
        { title: 'page', snippet: 'text', publishedAt: 'today', providers: ['a', 'b'] },
        { url: link + '?id=2' }
    ]);
});
it('复核查询与主会话缓存隔离', async () => {
    const { reviewScope } = await import('@/agent/tools/builtin/web-reader');
    const approve = buildToolApproval('review-session');
    const run = searchTools('review-session').WebSearch.execute!;
    for (const scope of [undefined, undefined, 'review-id']) {
        const toolCall = { toolName: 'WebSearch', toolCallId: 'search', input: q };
        await approve({ toolCall });
        const options = { toolCallId: 'search', messages: [], context: {}, [reviewScope]: scope };
        expect(await run(q, options)).toMatchObject({ ok: true });
    }
    expect(transport).toHaveBeenCalledTimes(2);
});
it('8 个配置在总时限内返回，故障切换不重置时间', async () => {
    vi.useFakeTimers();
    try {
        const providers = Array.from({ length: 8 }, (_, i) => ({
            ...provider('brave', 'service' + i),
            apiKey: 'token' + i
        }));
        saveSearchSettings(config('parallel', providers));
        await runSearch(searchConfig()!, q, 'all');
        expect(transport).toHaveBeenCalledTimes(8);
    } finally {
        vi.useRealTimers();
    }
});

it('拒绝不累积绑定，其他待批调用可继续，过期后不能执行', async () => {
    vi.useFakeTimers();
    try {
        updateWebSettings({ requireApproval: 'always' });
        const approve = buildToolApproval('pending');
        const call = (toolCallId: string) => approve({ toolCall: { toolName: 'WebSearch', toolCallId, input: q } });
        await call('a');
        for (let i = 0; i < 70; i++) {
            expect(await call('b')).toMatchObject({ type: 'user-approval' });
            resolveSearchApproval('pending', 'b', q, false);
        }
        const run = (toolCallId: string) =>
            searchTools('pending').WebSearch.execute!(q, { toolCallId, messages: [], context: {} });
        expect(await run('b')).toMatchObject({ ok: false });
        const arm = resolveSearchApproval('pending', 'a', q, true);
        vi.advanceTimersByTime(90_000);
        arm?.();
        arm?.();
        expect(await run('a')).toMatchObject({ ok: true });
        expect(await run('a')).toMatchObject({ ok: false });
        await call('c');
        vi.advanceTimersByTime(31 * 60_000);
        resolveSearchApproval('pending', 'c', q, true)?.();
        expect(await run('c')).toMatchObject({ ok: false });
    } finally {
        vi.useRealTimers();
    }
});
it('前一家超时后总时限不再重置', async () => {
    updateWebSettings({ timeoutMs: 1000 });
    saveSearchSettings(config('fallback', [provider('searxng'), provider('brave')]));
    transport.mockImplementationOnce(
        async (_url, _policy, signal) =>
            new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
    );
    const out = await runSearch(searchConfig()!, q, 'deadline');
    expect(out).toMatchObject({ ok: false, errors: [{ error: 'TIMEOUT' }] });
    expect(transport).toHaveBeenCalledTimes(1);
});

it('原生域名过滤空结果继续切换', async () => {
    saveSearchSettings(config('fallback', [provider('tavily'), provider('searxng')]));
    transport.mockResolvedValueOnce(result({ results: [] }));
    expect(await runSearch(searchConfig()!, { ...q, includeDomains: ['example.org'] }, 'native')).toMatchObject({
        results: [{ url: link }]
    });
});
it('跨适配器同一端点和密钥不能重复收费', () => {
    const a = provider('tavily'),
        b = { ...provider('custom'), endpoint: 'https://api.tavily.com/search/' };
    expect(() => normalizeSearch(config('parallel', [a, b]))).toThrow();
});

it.each(['brave', 'searxng', 'tavily', 'exa', 'zhipu', 'custom'] as const)(
    '检索条件按实际协议下发或显式报告 %s',
    async (kind) => {
        saveSearchSettings(config('single', [provider(kind)]));
        const out = await runSearch(searchConfig()!, { ...q, language: 'zh-TW', timeRange: 'week' }, 'options');
        const [url, opts] = transport.mock.calls[0];
        const args = opts.api?.body ? JSON.parse(opts.api.body) : Object.fromEntries(new URL(url).searchParams);
        if (kind === 'brave') expect(args).toMatchObject({ search_lang: 'zh-hant', freshness: 'pw' });
        if (kind === 'searxng') expect(args).toMatchObject({ language: 'zh-TW', time_range: 'week' });
        if (kind === 'tavily') expect(args.time_range).toBe('week');
        if (kind === 'exa') expect(args.startPublishedDate).toBeTruthy();
        if (kind === 'zhipu') expect(args.search_recency_filter).toBe('oneWeek');
        if (!['searxng', 'brave'].includes(kind)) expect(JSON.stringify(out)).toContain('language');
        if (kind === 'custom') expect(JSON.stringify(out)).toContain('timeRange');
    }
);

it('搜索合并参数乱序的同页，保留签名链接原样', () => {
    const a = { url: link + '?z=x%20y&a=2&spm=track', title: 'a', snippet: 's', providers: ['a'] };
    const b = { ...a, url: link + '?a=2&z=x+y', title: 'long', snippet: 'longer', providers: ['b'] };
    const signed = link + '?z=x%20y&a=2&X-Amz-Signature=example';
    expect(rank([[a], [b, { ...b, url: signed }]], 5)).toMatchObject([
        { url: link + '?z=x%20y&a=2', title: 'long', snippet: 'longer' },
        { url: signed }
    ]);
});
