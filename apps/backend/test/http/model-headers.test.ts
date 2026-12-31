import { readFileSync, writeFileSync } from 'node:fs';

import { beforeAll, expect, it, vi } from 'vitest';

import { createModel } from '@/agent/model/provider';
import { paths } from '@/config/paths';
import { configuredSecrets, getProvider, resolveModelRef } from '@/config/settings-store';
import settings from '@/http/routes/settings';
import { redact } from '@/platform/logging/redact';

const provider = {
    name: 'demo',
    kind: 'openai-compatible',
    baseURL: 'https://example.test/v1',
    apiKey: 'fake-test-key',
    models: ['m']
};
function request(path: string, body: unknown, method = 'POST') {
    return settings.request('/api/settings/' + path, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
}

const invalid = [
    { 'X-Test': '' },
    { 'X-Test': 'bad\r\nvalue' },
    { 'X-Test': 123 },
    { 'X-Test': 'abc', 'x-test': 'bad' }
];
const providers = invalid.map((headers, i) => ({ ...provider, name: 'bad' + i, headers }));
beforeAll(() => {
    // 在测试隔离目录写入文件，模拟应用首次读取手工编辑的 settings.json。
    writeFileSync(paths.settingsPath(), JSON.stringify({ model: { providers: [...providers, provider] } }));
    expect(getProvider('demo')).toBeDefined();
});
it.each(providers)('手改配置 $name 的坏请求头会在发送前拦截，测试和发现需给出明确原因', async ({ name }) => {
    const fetcher = vi.spyOn(globalThis, 'fetch');
    try {
        const config = resolveModelRef(name + '/m');
        expect(config).not.toBeNull();
        expect(() => createModel(config!)).toThrow(/请求头/);
        for (const operation of ['test', 'discover']) {
            const res = await request('providers/' + name + '/' + operation, { model: 'm' });
            expect(await res.json()).toMatchObject({ data: { error: expect.stringContaining('请求头') } });
        }
        expect(fetcher).not.toHaveBeenCalled();
    } finally {
        fetcher.mockRestore();
    }
});

it('短标签不能参与全局日志子串替换，长凭据仍脱敏', async () => {
    const headers = {
        'X-Version': '1',
        'X-Tag': 'demo',
        'X-Mode': 'a',
        'X-Flag': 'true',
        'X-Custom': 'fake-long-credential'
    };
    expect((await request('providers', { ...provider, name: 'redaction', headers })).status).toBe(200);
    const text = 'demo: attempt 1 true';
    expect(redact(text + ' fake-long-credential')).toBe(text + ' ***REDACTED***');
    expect(configuredSecrets()).not.toContain('1');
    expect(configuredSecrets()).toContain(headers['X-Custom']);
    expect(redact({ 'X-Token': 'abc' })).toEqual({ 'X-Token': '***REDACTED***' });
});

it.each([
    ['数量', 'too-many', Object.fromEntries(Array.from({ length: 33 }, (_, i) => ['X-' + i, 'ok']))],
    ['名称', 'long-name', { ['x'.repeat(129)]: 'ok' }],
    ['值字节数', 'long-value', { 'X-Large': '追'.repeat(2731) }]
] as const)('超限的请求头%s不能通过创建、更新或导入写入磁盘', async (_, name, headers) => {
    const incoming = { ...provider, name, headers };
    const before = readFileSync(paths.settingsPath(), 'utf8');
    expect((await request('providers', incoming)).status).toBe(400);
    expect((await request('providers/demo', { headers }, 'PUT')).status).toBe(400);
    expect((await request('import', { model: { providers: [incoming] } })).status).toBe(400);
    expect(getProvider(name)).toBeUndefined();
    expect(readFileSync(paths.settingsPath(), 'utf8')).toBe(before);
});

it('请求头数量、名称、UTF-8 值字节数恰好到达上限仍可保存', async () => {
    const headers = Object.fromEntries(Array.from({ length: 31 }, (_, i) => ['x-' + i, 'ok']));
    const key = 'x'.repeat(128);
    headers[key] = '追'.repeat(2730) + 'ab';
    expect((await request('providers', { ...provider, name: 'boundary', headers })).status).toBe(200);
    expect(getProvider('boundary')?.headers).toEqual(headers);
});
