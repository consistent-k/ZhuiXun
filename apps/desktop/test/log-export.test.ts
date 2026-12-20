import { afterEach, expect, it, vi } from 'vitest';

import { exportLogsApi } from '@/services/log';

vi.mock('@/utils/request', () => ({
    default: {},
    API_BASE_URL: 'http://localhost',
    authHeaders: () => ({ 'x-test': 'fixture' })
}));

afterEach(() => {
    vi.unstubAllGlobals();
});

it('日志仅通过带认证头的应用内请求导出', async () => {
    const sample = '{"msg":"example"}\n';
    const fetchLog = vi
        .fn()
        .mockResolvedValue(
            new Response(sample, { headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } })
        );
    vi.stubGlobal('fetch', fetchLog);
    expect(await (await exportLogsApi()).text()).toBe(sample);
    expect(fetchLog).toHaveBeenCalledWith('http://localhost/api/logs/export', { headers: { 'x-test': 'fixture' } });
});

it.each([404, 500, 200])('日志导出不把错误响应下载成文件 %i', async (status) => {
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('{}', { status, headers: { 'Content-Type': 'application/json' } }))
    );
    await expect(exportLogsApi()).rejects.toThrow(status === 404 ? '当天暂无日志文件' : '日志导出失败');
});
