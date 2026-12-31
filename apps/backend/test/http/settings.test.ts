import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as settingsStore from '@/config/settings-store';
import settings from '@/http/routes/settings';
import { getConversationStore } from '@/modules/conversations';
import { WebAccessError } from '@/platform/web';
import type * as webModule from '@/platform/web';

const external = vi.hoisted(() => ({ model: vi.fn(), generate: vi.fn(), fetchPage: vi.fn() }));
vi.mock('@/agent/model/provider', () => ({ createModel: external.model }));
vi.mock('ai', () => ({ generateText: external.generate }));
vi.mock('@/platform/web', async (original) => ({
    ...(await original<typeof webModule>()),
    fetchReadablePage: external.fetchPage
}));

async function request(path: string, method = 'GET', body?: unknown, status = 200) {
    const response = await settings.request(`/api/settings/${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    expect(response.status).toBe(status);
    expect(response.headers.get('content-type')).toContain('application/json');
    const result = (await response.json()) as { code: number; message?: string; data: unknown };
    expect(result.code).toBe(status === 200 ? 0 : status);
    return result;
}
const provider = {
    name: 'demo',
    kind: 'openai' as const,
    baseURL: 'https://example.test',
    apiKey: 'test-only-secret',
    models: ['m']
};

beforeEach(() => {
    vi.restoreAllMocks();
    external.model.mockReset().mockReturnValue({ modelId: 'fake' });
    external.generate.mockReset().mockResolvedValue({ text: 'pong' });
    external.fetchPage.mockReset().mockResolvedValue({ title: 'Page', content: 'body', truncated: false });
    for (const p of settingsStore.listProviders()) settingsStore.deleteProvider(p.name);
    settingsStore.importSettings({ model: { providers: [], activeModel: undefined }, app: {}, env: {} });
});

describe('settings real HTTP router', () => {
    it('清空最后一个上下文上限时保留已保存的密钥和模型', async () => {
        await request('providers', 'POST', { ...provider, modelMeta: { m: { contextWindow: 8192 } } });
        const retained = await request('providers/demo', 'PUT', { models: ['m'] });
        expect(retained.data).toMatchObject({ modelMeta: { m: { contextWindow: 8192 } } });
        await request('providers/demo', 'PUT', { modelMeta: {} });
        const { data } = await request('model');
        expect(data).toMatchObject({ providers: [{ configured: true, models: ['m'] }] });
        expect(JSON.stringify(data)).not.toContain('modelMeta');
    });

    it('provider CRUD masks keys, keeps saved keys on edits, validates active references and maps conflicts', async () => {
        const created = await request('providers', 'POST', provider);
        expect(created.data).toMatchObject({ name: 'demo', configured: true });
        expect(JSON.stringify(created)).not.toContain(provider.apiKey);
        await request('providers', 'POST', provider, 409);
        await request('providers/nope', 'PUT', {}, 404);
        await request('model/active', 'PUT', { activeModel: 'unknown/m' }, 400);
        expect((await request('model/active', 'PUT', { activeModel: 'demo/m' })).data).toMatchObject({
            activeModel: 'demo/m'
        });
        await request('providers/demo', 'PUT', { name: 'renamed', modelMeta: { m: { contextWindow: 1234 } } });
        const model = await request('model');
        expect(model.data).toMatchObject({ activeModel: 'renamed/m' });
        expect(model.data).toMatchObject({ providers: [{ name: 'renamed', configured: true }] });
        expect(JSON.stringify(model)).not.toContain('test-only-secret');
        const exported = await request('export');
        expect(JSON.stringify(exported)).not.toContain('test-only-secret');
        expect((await request('providers/renamed', 'DELETE')).data).toMatchObject({ deleted: true });
        expect((await request('providers/renamed', 'DELETE')).data).toMatchObject({ deleted: false });
        expect((await request('providers', 'POST', { ...provider, apiKey: undefined })).data).toMatchObject({
            configured: false
        });
    });

    it.each([
        ['providers', 'POST', null],
        ['providers', 'POST', { ...provider, name: 'bad/name' }],
        ['providers/demo', 'PUT', { modelMeta: { m: { contextWindow: 0 } } }],
        ['model/active', 'PUT', {}],
        ['providers/demo/test', 'POST', { model: 1 }],
        ['app', 'PUT', { autoCompactThreshold: 49 }],
        ['import', 'POST', { env: [] }],
        ['env', 'POST', { key: 'bad', value: 'x' }],
        ['web', 'PUT', { allowedHosts: ['https://bad/path'] }],
        ['web/test', 'POST', { url: '' }]
    ])('rejects bad request shape for %s', async (path, method, body) => {
        const result = await request(path as string, method as string, body, 400);
        expect(result.message).toContain('请求参数不合法');
    });

    it.each([
        ['providers', 'POST'],
        ['providers/demo', 'PUT'],
        ['model/active', 'PUT'],
        ['app', 'PUT'],
        ['import', 'POST'],
        ['env', 'POST'],
        ['web', 'PUT'],
        ['web/test', 'POST']
    ])('rejects malformed JSON for %s', async (path, method) => {
        const response = await settings.request(`/api/settings/${path}`, {
            method,
            headers: { 'content-type': 'application/json' },
            body: '{'
        });
        expect(response.status).toBe(400);
        expect(((await response.json()) as { code: number }).code).toBe(400);
    });

    it('首次添加自动设为默认，删除前校验替代项并原子更新', async () => {
        await request('providers', 'POST', { ...provider, models: [] });
        await request('providers/demo', 'PUT', { models: ['vendor/a', 'vendor/b'] });
        expect(settingsStore.getModelSettings().activeModel).toBe('demo/vendor/a');
        await request('providers/demo?replacement=demo/missing', 'PUT', { models: ['vendor/b'] }, 400);
        expect(settingsStore.getProvider('demo')?.models).toEqual(['vendor/a', 'vendor/b']);
        await request('providers/demo?replacement=demo%2Fvendor%2Fb', 'PUT', { models: ['vendor/b'] });
        await request('providers', 'POST', { ...provider, name: 'other' });
        expect(settingsStore.getModelSettings().activeModel).toBe('demo/vendor/b');
        await request('providers/demo?replacement=other%2Fm', 'DELETE');
        expect(settingsStore.getModelSettings().activeModel).toBe('other/m');
        await request('providers/other', 'DELETE');
        expect(settingsStore.getModelSettings().activeModel).toBeUndefined();
    });
    it('获取模型仅返回去重的 ID，拒绝跳转和密钥回显', async () => {
        settingsStore.addProvider(provider);
        const fetcher = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(Response.json({ data: [{ id: 'org/m' }, { id: 'org/m' }, { id: provider.apiKey }] }))
            .mockResolvedValueOnce(new Response(provider.apiKey, { status: 401 }));
        expect((await request('providers/demo/discover', 'POST')).data).toEqual({ models: ['org/m'] });
        expect(fetcher).toHaveBeenCalledWith(
            new URL(provider.baseURL + '/models'),
            expect.objectContaining({ redirect: 'error', headers: { Authorization: 'Bearer ' + provider.apiKey } })
        );
        expect((await request('providers/demo/discover', 'POST')).data).toEqual({
            models: [],
            error: '认证失败，请检查 API Key'
        });
    });
    it.each(['anthropic', 'google'] as const)('分页读取 %s 的可用模型', async (kind) => {
        const google = kind === 'google';
        settingsStore.addProvider({ ...provider, kind });
        const fetcher = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(
                Response.json(
                    google
                        ? {
                              models: [
                                  { name: 'models/a' },
                                  { name: 'models/b', supportedGenerationMethods: ['embedContent'] }
                              ],
                              nextPageToken: 'next'
                          }
                        : { data: [{ id: 'a' }], has_more: true, last_id: 'next' }
                )
            )
            .mockResolvedValueOnce(
                Response.json(google ? { models: [{ name: 'models/c' }] } : { data: [{ id: 'c' }] })
            );
        expect((await request('providers/demo/discover', 'POST')).data).toEqual({ models: ['a', 'c'] });
        expect(fetcher).toHaveBeenLastCalledWith(
            new URL(provider.baseURL + '/models?' + (google ? 'pageToken' : 'after_id') + '=next'),
            expect.objectContaining({
                headers: expect.objectContaining({ [google ? 'x-goog-api-key' : 'x-api-key']: provider.apiKey })
            })
        );
    });
    it('connectivity tests use only backend keys and return business failures in a successful envelope', async () => {
        await request('providers/missing/test', 'POST', { model: 'm' }, 404);
        settingsStore.addProvider({ ...provider, apiKey: '' });
        expect((await request('providers/demo/test', 'POST', { model: 'm' })).data).toEqual({
            ok: false,
            error: '未配置 API Key'
        });
        settingsStore.updateProvider('demo', { apiKey: provider.apiKey, models: [] });
        expect((await request('providers/demo/test', 'POST', { model: 'm' })).data).toMatchObject({
            error: '未配置此模型'
        });
        settingsStore.updateProvider('demo', { models: ['m'] });
        expect((await request('providers/demo/test', 'POST', { model: 'm' })).data).toMatchObject({ ok: true });
        expect(external.model).toHaveBeenLastCalledWith({
            kind: 'openai',
            baseURL: provider.baseURL,
            apiKey: provider.apiKey,
            modelName: 'm'
        });
        expect(external.generate).toHaveBeenCalledWith({
            model: { modelId: 'fake' },
            prompt: 'ping',
            maxOutputTokens: 1,
            maxRetries: 0,
            abortSignal: expect.any(AbortSignal)
        });
        await request('providers/demo/test', 'POST', {}, 400);
        await request('providers/demo/test', 'POST', { model: 'm', apiKey: 'temporary' }, 400);
        external.generate
            .mockRejectedValueOnce({ statusCode: 429, message: provider.apiKey })
            .mockRejectedValueOnce(new Error(provider.apiKey));
        expect((await request('providers/demo/test', 'POST', { model: 'm' })).data).toEqual({
            ok: false,
            error: '请求受限，请检查额度或稍后重试'
        });
        expect((await request('providers/demo/test', 'POST', { model: 'm' })).data).toMatchObject({
            error: '连接失败，请检查网络和接口地址'
        });
    });

    it.each([
        { autoCompactThreshold: 49 },
        { autoCompactThreshold: 96 },
        { maxAgentSteps: 9 },
        { maxAgentSteps: 201 },
        { repeatErrorLimit: 1 },
        { repeatErrorLimit: 11 },
        { modelMaxRetries: -1 },
        { modelMaxRetries: 6 },
        { maxAgentSteps: 20.5 },
        { defaultAgentMode: 'unknown' },
        { promptCaching: 'yes' }
    ])('rejects the same invalid preferences in update and import: %j', async (patch) => {
        const before = settingsStore.getAppSettings();
        await request('app', 'PUT', patch, 400);
        await request('import', 'POST', { app: patch }, 400);
        expect(settingsStore.getAppSettings()).toEqual(before);
    });

    it.each([
        { autoCompactThreshold: 50, maxAgentSteps: 10, repeatErrorLimit: 2, modelMaxRetries: 0 },
        { autoCompactThreshold: 95, maxAgentSteps: 200, repeatErrorLimit: 10, modelMaxRetries: 5 }
    ])('accepts the same preference boundaries in update and import: %j', async (patch) => {
        expect((await request('app', 'PUT', patch)).data).toMatchObject(patch);
        await request('import', 'POST', { app: patch });
        expect((await request('app')).data).toMatchObject(patch);
    });

    it('exposes resolved preferences without allowing HTTP to change server-only fields', async () => {
        const before = settingsStore.getAppSettings();
        const result = await request('app', 'PUT', {
            maxConsecutiveWakes: before.maxConsecutiveWakes === 1 ? 2 : 1,
            goalMaxRounds: before.goalMaxRounds === 1 ? 2 : 1,
            promptCaching: !before.promptCaching
        });
        expect(result.data).toMatchObject({
            maxConsecutiveWakes: before.maxConsecutiveWakes,
            goalMaxRounds: before.goalMaxRounds,
            promptCaching: !before.promptCaching
        });
        expect((await request('app')).data).toEqual(settingsStore.getAppSettings());
    });

    it('新增模式不能覆盖已有环境变量，编辑仍能替换且接口只返回键名', async () => {
        const key = 'HTTP_TEST_CREATE_ONLY';
        try {
            await request('env?createOnly=true', 'POST', { key, value: 'first' });
            await request('env?createOnly=true', 'POST', { key, value: 'second' }, 409);
            expect(process.env[key]).toBe('first');
            await request('env', 'POST', { key, value: 'edited' });
            expect(process.env[key]).toBe('edited');
            expect(JSON.stringify(await request('env'))).not.toContain('edited');
        } finally {
            await request(`env/${key}`, 'DELETE');
        }
    });

    it('app, environment and import/export preserve validation and key-only views', async () => {
        expect(
            (
                await request('app', 'PUT', {
                    defaultAgentMode: 'progressive',
                    autoCompactEnabled: false,
                    autoCompactThreshold: 80
                })
            ).data
        ).toMatchObject({ defaultAgentMode: 'progressive', autoCompactThreshold: 80 });
        expect((await request('app')).data).toMatchObject({ autoCompactEnabled: false });
        await request('env', 'POST', { key: 'HTTP_TEST_TOKEN', value: 'env-test-secret' });
        expect((await request('env')).data).toMatchObject({ keys: expect.arrayContaining(['HTTP_TEST_TOKEN']) });
        expect(JSON.stringify(await request('env'))).not.toContain('env-test-secret');
        await request('env', 'POST', { key: 'API_AUTH_TOKEN', value: 'blocked' }, 400);
        expect((await request('env/HTTP_TEST_TOKEN', 'DELETE')).data).toMatchObject({ removed: true });
        expect(
            (
                await request('import', 'POST', {
                    model: { providers: [provider], activeModel: 'demo/m' },
                    env: { IMPORT_TEST: 'hidden' },
                    app: { defaultAgentMode: 'routed' }
                })
            ).data
        ).toEqual({ imported: true, envNeedsRestart: true });
        expect((await request('import', 'POST', { app: {} })).data).toMatchObject({ envNeedsRestart: false });
        expect((await request('model')).data).toMatchObject({ providers: [{ name: 'demo' }] });
        expect((await request('export')).data).toMatchObject({ model: { providers: [{ apiKey: '' }] } });
        expect((await request('export')).data).toMatchObject({ env: { IMPORT_TEST: '' } });
        expect(JSON.stringify(await request('export'))).not.toContain('hidden');
        await request('import', 'POST', { web: { blockedHosts: ['https://bad.example/path'] } }, 400);
        await request('import', 'POST', { memory: { enabled: 'no' } }, 400);
        await request('import', 'POST', { web: { fetchEnabled: false }, memory: { autoDream: false } });
        expect((await request('export')).data).toMatchObject({
            web: { fetchEnabled: false },
            memory: { autoDream: false }
        });
    });

    it('web tests forward the saved policy, clamp previews and format errors without network access', async () => {
        const config = {
            enabled: false,
            fetchEnabled: false,
            proxyUrl: 'http://127.0.0.1:7890',
            allowedHosts: ['example.test'],
            blockedHosts: ['private.test'],
            requireApproval: 'always',
            timeoutMs: 1200,
            maxBytes: 65536,
            maxChars: 4000
        };
        expect((await request('web', 'PUT', config)).data).toEqual(config);
        await request('web', 'PUT', { proxyUrl: 'http://user:password@proxy.example:7890' }, 400);
        await request('import', 'POST', { web: { proxyUrl: 'http://proxy.example:7890' } });
        expect((await request('export')).data).not.toHaveProperty('web.proxyUrl');
        expect((await request('web')).data).toEqual(config);
        const result = (await request('web/test', 'POST', { url: ' https://example.test/page ' })).data;
        expect(result).toEqual({ ok: true, detail: 'Page · 4 字符', ms: expect.any(Number) });
        expect(external.fetchPage).toHaveBeenLastCalledWith('https://example.test/page', {
            proxyUrl: config.proxyUrl,
            allowedHosts: config.allowedHosts,
            blockedHosts: config.blockedHosts,
            timeoutMs: 1200,
            maxBytes: 65536,
            maxChars: 2000
        });
        external.fetchPage.mockResolvedValueOnce({ content: 'short', truncated: true });
        expect((await request('web/test', 'POST', { url: 'x' })).data).toMatchObject({ detail: '5 字符（已截断）' });
        for (const [error, detail] of [
            [new WebAccessError('EMPTY_CONTENT', '网页没有可读正文'), 'EMPTY_CONTENT: 网页没有可读正文'],
            [new WebAccessError('NETWORK_ERROR', '响应解压失败'), 'NETWORK_ERROR: 响应解压失败'],
            [new WebAccessError('NETWORK_ERROR', 'denied'), 'NETWORK_ERROR: denied'],
            [new Error('plain'), 'plain'],
            ['string failure', 'string failure']
        ] as const) {
            external.fetchPage.mockRejectedValueOnce(error);
            expect((await request('web/test', 'POST', { url: 'x' })).data).toEqual({
                ok: false,
                detail,
                ms: expect.any(Number)
            });
        }
    });

    it('dependency failures use safe stable 500 messages instead of leaking stored keys', async () => {
        for (const [fn, path, method, body] of [
            ['addProvider', 'providers', 'POST', provider],
            ['updateProvider', 'providers/demo', 'PUT', {}],
            ['deleteProvider', 'providers/demo', 'DELETE', undefined],
            ['setActiveModel', 'model/active', 'PUT', { activeModel: 'demo/m' }],
            ['updateAppSettings', 'app', 'PUT', {}],
            ['importSettings', 'import', 'POST', {}],
            ['setEnvVar', 'env', 'POST', { key: 'SAFE_TEST', value: 'x' }],
            ['updateWebSettings', 'web', 'PUT', {}]
        ] as const) {
            const spy = vi.spyOn(settingsStore, fn).mockImplementation(() => {
                throw new Error('private-test-secret');
            });
            const result = await request(path, method, body, 500);
            expect(result.message).toContain('请查看后端日志');
            expect(JSON.stringify(result)).not.toContain('private-test-secret');
            spy.mockRestore();
        }
    });
});

it('允许仅配置单价与附件限制，拒绝缺失或负数单价', async () => {
    const pricing = { input: 0, output: 3, currency: 'CNY' };
    await request('providers', 'POST', { ...provider, modelMeta: { m: { pricing, attachmentMode: 'image' } } });
    expect((await request('providers/demo', 'PUT', { models: ['m'] })).data).toMatchObject({
        modelMeta: { m: { pricing, attachmentMode: 'image' } }
    });
    for (const invalid of [
        { ...pricing, input: -1 },
        { output: 1, currency: 'CNY' }
    ])
        await request('providers/demo', 'PUT', { modelMeta: { m: { pricing: invalid } } }, 400);
});

it('沙盒状态只读，不能通过设置接口解除隔离', async () => {
    vi.spyOn(await import('@/platform/sandbox'), 'sandboxProblem').mockResolvedValue('此平台暂不支持系统沙盒');
    expect((await request('sandbox')).data).toEqual({ available: false, reason: '此平台暂不支持系统沙盒' });
    expect(
        (await settings.request('/api/settings/sandbox', { method: 'PUT', body: JSON.stringify({ mode: 'host' }) }))
            .status
    ).toBe(404);
});

it('搜索密钥不进入设置响应或导出，留空保留，配置导入不改变搜索服务', async () => {
    const service = { id: 'search', kind: 'brave', name: 'demo', endpoint: '', enabled: true };
    const body = {
        enabled: true,
        strategy: 'single',
        defaultId: 'search',
        limit: 5,
        providers: [{ ...service, apiKey: 'synthetic-search-key' }]
    };
    try {
        const result = await request('search', 'PUT', body);
        expect(result.data).toMatchObject({
            providers: [{ configured: true, endpoint: 'https://api.search.brave.com/res/v1/web/search' }]
        });
        const revision = (result.data as { revision: string }).revision;
        await request('search', 'PUT', { ...body, revision, providers: [service] });
        await request('search', 'PUT', { ...body, revision, limit: 9 }, 409);
        expect(settingsStore.searchConfig()?.limit).toBe(5);
        await request('import', 'POST', { search: { enabled: false } });
        expect(settingsStore.searchConfig()?.providers[0].apiKey).toBe('synthetic-search-key');
        expect(settingsStore.searchConfig()?.enabled).toBe(true);
        expect(JSON.stringify([result, await request('search'), await request('export')])).not.toContain(
            'synthetic-search-key'
        );
        await request(
            'search',
            'PUT',
            { ...body, revision: settingsStore.getSearchSettings().revision, providers: [{ ...service, kind: 'exa' }] },
            400
        );
        await request('search/test', 'POST', { id: 'missing' }, 400);
    } finally {
        settingsStore.saveSearchSettings({ ...body, enabled: false, providers: [], defaultId: '' });
    }
});

it('本机兼容服务可以免密发现和测试模型，远端服务仍要求密钥', async () => {
    const fetcher = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ data: [{ id: 'qwen' }] }));
    await request('providers', 'POST', {
        ...provider,
        kind: 'openai-compatible',
        baseURL: 'http://127.0.0.1:11434/v1',
        apiKey: ''
    });
    expect((await request('providers/demo/discover', 'POST')).data).toEqual({ models: ['qwen'] });
    expect(fetcher).toHaveBeenCalledWith(
        new URL('http://127.0.0.1:11434/v1/models'),
        expect.objectContaining({ headers: {} })
    );
    expect((await request('providers/demo/test', 'POST', { model: 'm' })).data).toMatchObject({ ok: true });
    await request('providers/demo', 'PUT', { baseURL: 'http://localhost.example.com/v1' });
    expect((await request('providers/demo/discover', 'POST')).data).toMatchObject({ error: '未配置 API Key' });
    expect(fetcher).toHaveBeenCalledOnce();
});
it('更换模型地址或协议不能转发已保存的密钥', async () => {
    await request('providers', 'POST', provider);
    expect((await request('providers/demo', 'PUT', { baseURL: 'https://other.example/v1' })).data).toMatchObject({
        configured: false
    });
    await request('providers/demo', 'PUT', { apiKey: provider.apiKey });
    expect((await request('providers/demo', 'PUT', { kind: 'openai-compatible' })).data).toMatchObject({
        configured: false
    });
});

it('模型创建、修改和导入都拒绝地址夹带凭据', async () => {
    for (const baseURL of [
        'https://demo.test/?token=secret',
        'https://u:p@demo.test',
        'https://demo.test/v1?key=secret'
    ]) {
        const item = { ...provider, baseURL };
        await request('providers', 'POST', item, 400);
        await request('providers/demo', 'PUT', { baseURL }, 400);
        await request('import', 'POST', { model: { providers: [item] } }, 400);
    }
});

it('旧配置地址只在列表和导出保留主机与路径', async () => {
    const { paths } = await import('@/config/paths');
    const fs = await import('node:fs/promises');
    const file = paths.settingsPath();
    const saved = await fs.readFile(file, 'utf8');
    try {
        await fs.writeFile(
            file,
            JSON.stringify({
                model: {
                    providers: [{ ...provider, baseURL: 'https://legacy:private@example.test/v1?token=old-secret' }]
                }
            })
        );
        vi.resetModules();
        const store = await import('@/config/settings-store');
        for (const items of [store.listProviders(), store.exportSettings().model?.providers]) {
            expect(items?.[0].baseURL).toBe('https://example.test/v1');
            expect(JSON.stringify(items)).not.toContain('old-secret');
        }
        const view = store.listProviders()[0];
        store.updateProvider(view.name, { name: 'renamed', baseURL: view.baseURL, apiKey: '' });
        store.importSettings(store.exportSettings());
        expect(store.getProvider('renamed')).toMatchObject({
            baseURL: 'https://legacy:private@example.test/v1?token=old-secret',
            apiKey: provider.apiKey
        });
        const { redact } = await import('@/platform/logging/redact');
        expect(redact('private old-secret')).not.toMatch(/private|old-secret/);
    } finally {
        await fs.writeFile(file, saved);
    }
});
it('未配置远程服务时禁止默认激活，允许本机免密服务', async () => {
    await request('providers', 'POST', { ...provider, apiKey: '' });
    expect(settingsStore.getModelSettings().activeModel).toBeUndefined();
    await request('model/active', 'PUT', { activeModel: 'demo/m' }, 400);
    await request('providers', 'POST', {
        ...provider,
        name: 'local',
        kind: 'openai-compatible',
        apiKey: '',
        baseURL: 'http://localhost:11434/v1'
    });
    expect(settingsStore.getModelSettings().activeModel).toBe('local/m');
});

it('国际化域名保存为 ASCII，端口规则明确拒绝', async () => {
    const out = await request('web', 'PUT', { blockedHosts: ['例子.测试'] });
    expect(out.data).toMatchObject({ blockedHosts: [new URL('https://例子.测试').hostname] });
    await request('web', 'PUT', { blockedHosts: ['example.com:443'] }, 400);
});

it('新增、更新和导入均按实际协议校验默认强度，失败不改动已保存配置', async () => {
    const invalid = { m: { reasoning: { default: 'high' } } };
    const compatible = { ...provider, kind: 'openai-compatible' };
    await request('providers', 'POST', { ...compatible, modelMeta: invalid }, 400);
    await request('providers', 'POST', compatible);
    await request('providers/demo', 'PUT', { modelMeta: invalid }, 400);
    await request('import', 'POST', { model: { providers: [{ ...compatible, modelMeta: invalid }] } }, 400);
    expect(settingsStore.getProvider('demo')?.modelMeta).toBeUndefined();
    await request('providers/demo', 'PUT', { modelMeta: { m: { reasoning: { efforts: ['high'], default: 'high' } } } });
    expect(settingsStore.resolveModelRef('demo/m')?.reasoning?.default).toBe('high');
});

it('兼容接口不会继承同名原生模型的推理档位', async () => {
    const model = 'gpt-5.4';
    await request('providers', 'POST', { ...provider, kind: 'openai-compatible', models: [model] });
    const { data } = await request('model');
    expect(data).not.toHaveProperty('providers.0.reasoningEfforts');
    await request('providers/demo/model', 'PUT', { model, effort: 'high' }, 400);
});

it('自定义档位与默认强度保存在单模型元数据中，导入导出、清空和禁用不会影响其他模型', async () => {
    const model = 'org/model';
    const path = 'providers/demo/model';
    await request('providers', 'POST', {
        ...provider,
        kind: 'openai-compatible',
        models: [model, 'm'],
        modelMeta: { m: { contextWindow: 8192 } }
    });
    await request(path, 'PUT', { model, effort: 'high' }, 400);
    await request(path, 'PUT', { model: 'missing', effort: null }, 404);
    const reasoning = { efforts: ['low', 'high'], default: 'high' };
    const { data } = await request(path, 'PUT', { model, meta: { reasoning } });
    expect(data).toMatchObject({
        providers: [
            {
                reasoningEfforts: { [model]: ['low', 'high'] },
                modelMeta: { [model]: { reasoning }, m: { contextWindow: 8192 } }
            }
        ]
    });
    expect(JSON.stringify(data)).not.toContain(provider.apiKey);
    await request(path, 'PUT', { model, effort: 'medium' }, 400);
    await request(path, 'PUT', { model, effort: 'low' });
    expect(settingsStore.resolveModelRef('demo/' + model)?.reasoning?.default).toBe('low');
    const exported = await request('export');
    await request(path, 'PUT', { model, effort: null });
    expect(settingsStore.resolveModelRef('demo/' + model)?.reasoning?.default).toBeUndefined();
    await request(path, 'PUT', { model, meta: { reasoning: { efforts: [] } } });
    await request(path, 'PUT', { model, effort: 'low' }, 400);
    await request('import', 'POST', exported.data);
    expect(settingsStore.resolveModelRef('demo/' + model)?.reasoning).toEqual({ ...reasoning, default: 'low' });
    for (const invalid of [
        { efforts: ['bad'] },
        { efforts: ['high', 'high'] },
        { efforts: ['low'], default: 'high' }
    ]) {
        await request(path, 'PUT', { model, meta: { reasoning: invalid } }, 400);
        await request(
            'import',
            'POST',
            { model: { providers: [{ ...provider, modelMeta: { m: { reasoning: invalid } } }] } },
            400
        );
    }
});

it('自动识别可被显式禁用，恢复自动后按原模型能力生效', async () => {
    const model = 'gpt-5.4';
    await request('providers', 'POST', { ...provider, models: [model] });
    const edit = (change: object) => request('providers/demo/model', 'PUT', { model, ...change });
    expect((await edit({ effort: 'high' })).data).toMatchObject({
        providers: [{ reasoningEfforts: { [model]: expect.arrayContaining(['high']) } }]
    });
    const disabled = await edit({ meta: { reasoning: { efforts: [] } } });
    expect(disabled.data).toMatchObject({
        providers: [{ detectedReasoningEfforts: { [model]: expect.arrayContaining(['high']) } }]
    });
    await request('providers/demo/model', 'PUT', { model, effort: 'high' }, 400);
    await edit({ meta: {} });
    await edit({ effort: 'low' });
    await edit({ effort: null });
    expect(settingsStore.getProvider('demo')?.modelMeta).toBeUndefined();
});

const withDefault = { ...provider, models: ['gpt-5.4'], modelMeta: { 'gpt-5.4': { reasoning: { default: 'high' } } } };
it('同名导入不能借前一条的元数据写入不支持的默认档位', async () => {
    await request(
        'import',
        'POST',
        { model: { providers: [withDefault, { ...provider, models: withDefault.models, kind: 'openai-compatible' }] } },
        400
    );
    expect(settingsStore.listProviders()).toHaveLength(0);
});
it('省略模型列表的导入按空列表校验和裁剪', async () => {
    await request('providers', 'POST', withDefault);
    await request('import', 'POST', {
        model: { providers: [{ ...provider, kind: 'openai-compatible', models: undefined }] }
    });
    const saved = settingsStore.getProvider(provider.name);
    expect(saved?.models).toEqual([]);
    expect(saved?.modelMeta?.['gpt-5.4']).toBeUndefined();
});
it('切换协议拒绝不支持的默认档位时指出模型和处理入口', async () => {
    await request('providers', 'POST', withDefault);
    const result = await request('providers/demo', 'PUT', { kind: 'openai-compatible' }, 400);
    expect(result.message).toMatch(/gpt-5\.4.*模型设置/);
    expect(settingsStore.getProvider('demo')?.kind).toBe('openai');
});

it('自定义头仅返回名称，测试和发现使用已保存的值，改址不继承凭据', async () => {
    const baseURL = 'https://openrouter.ai/api/v1';
    const headers = { 'X-Custom': 'test-only-header-secret' };
    const created = await request('providers', 'POST', { ...provider, baseURL, headers });
    expect(created.data).toMatchObject({ headerNames: ['x-custom'] });
    const exported = await request('export');
    for (const result of [created, exported, await request('model')]) {
        expect(JSON.stringify(result)).not.toContain(headers['X-Custom']);
        expect(JSON.stringify(result)).not.toContain('X-OpenRouter-Title');
    }
    await request('import', 'POST', exported.data);
    await request('providers/demo', 'PUT', { headers: { 'X-CUSTOM': '' } });
    expect(settingsStore.resolveModelRef('demo/m')?.headers).toEqual({ 'x-custom': headers['X-Custom'] });
    expect(settingsStore.configuredSecrets()).toContain(headers['X-Custom']);
    await request('providers/demo/test', 'POST', { model: 'm' });
    expect(external.model).toHaveBeenCalledWith(
        expect.objectContaining({ headers: { 'x-custom': headers['X-Custom'] } })
    );
    const mock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(Response.json({ data: [{ id: 'ok' }, { id: headers['X-Custom'] }] }));
    expect((await request('providers/demo/discover', 'POST')).data).toEqual({ models: ['ok'] });
    const sent = new Headers(mock.mock.calls[0][1]?.headers);
    expect(sent.get('x-custom')).toBe(headers['X-Custom']);
    expect(sent.has('X-OpenRouter-Title')).toBe(true);
    await request('providers/demo', 'PUT', { headers: {} });
    expect(settingsStore.getProvider('demo')?.headers).toBeUndefined();
    await request('providers/demo', 'PUT', { headers });
    await request('providers/demo', 'PUT', { baseURL: provider.baseURL, apiKey: 'replacement' });
    expect(settingsStore.getProvider('demo')?.headers).toBeUndefined();
});

it('拒绝归属覆盖、重复键、非法头和认证覆盖，普通网关允许自定义 X-Title', async () => {
    await request('providers', 'POST', { ...provider, headers: { 'X-Title': 'ok' } });
    const baseURL = 'https://openrouter.ai/api/v1';
    for (const headers of [
        { 'X-TITLE': 'x' },
        { 'HTTP-Referer': 'x' },
        { 'x-openrouter-title': 'x' },
        { Host: 'x' },
        { Authorization: 'x' },
        { 'X-Test': 'x', 'x-test': 'y' },
        { 'X Bad': 'x' },
        { 'X-Test': 'x\r\nInjected: x' }
    ]) {
        await request('providers/demo', 'PUT', { baseURL, headers }, 400);
    }
    await request(
        'import',
        'POST',
        { model: { providers: [{ ...provider, baseURL, headers: { 'X-Title': 'x' } }] } },
        400
    );
    expect(settingsStore.getProvider('demo')?.headers).toEqual({ 'x-title': 'ok' });
});

it('导入模型列表清理失效绑定，保留仍有效的会话模型', async () => {
    const store = getConversationStore();
    await request('providers', 'POST', { ...provider, models: ['old', 'm'] });
    for (const model of ['old', 'm'])
        await store.upsert('import-' + model, { title: 'fixture', messages: [], modelRef: 'demo/' + model });
    await request('import', 'POST', { model: { providers: [provider], activeModel: 'demo/m' } });
    expect((await store.get('import-old'))?.modelRef).toBeUndefined();
    expect((await store.get('import-m'))?.modelRef).toBe('demo/m');
});
it('导入拒绝不可编辑的环境变量，空占位与已配置状态分开', async () => {
    await request('import', 'POST', { env: { bad: 'x', NO_PARTIAL: 'x' } }, 400);
    expect(settingsStore.listEnvKeys()).not.toContain('NO_PARTIAL');
    await request('import', 'POST', { env: { PLACEHOLDER: '', LOCAL_VALUE: 'filled' } });
    await request('import', 'POST', { env: { LOCAL_VALUE: '' } });
    const { data } = await request('env');
    expect(data).toMatchObject({ pendingKeys: expect.arrayContaining(['PLACEHOLDER']) });
    expect(JSON.stringify(data)).not.toContain('filled');
    expect((data as { pendingKeys: string[] }).pendingKeys).not.toContain('LOCAL_VALUE');
});
