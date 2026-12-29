import type { SearchKind } from '@zhuixun/shared';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';

import { runProvider } from '@/agent/tools/builtin/search-providers';
import { searchTools, runSearch } from '@/agent/tools/builtin/web-search';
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
it('故障切换只在服务失败后启用，拒绝与空结果均不触发', async () => {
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
    expect(await runSearch(searchConfig()!, q, 'c')).toMatchObject({ ok: false });
    expect(transport).toHaveBeenCalledTimes(4);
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

// 审批与搜索各有独立写队列，两者都落盘后才能回收临时目录。
afterEach(async () => {
    await Promise.all([flushPermissionAudit(), flushWebAudit()]);
});
