import { expect, it } from 'vitest';

import { nextSearchName, webPatch, withProviders } from '@/pages/settings/components/WebAccessPanel/draft';
import type { WebSettingsView } from '@/services';

const saved: WebSettingsView = {
    enabled: true,
    fetchEnabled: true,
    requireApproval: 'always',
    timeoutMs: 12500,
    maxBytes: 131073,
    maxChars: 9000,
    proxyUrl: '',
    allowedHosts: ['example.org'],
    blockedHosts: []
};
it('域名空行和首尾空格不改变实际规则', () => {
    expect(webPatch(saved, saved, ' example.org \n\n', '  ')).toEqual({});
});
it('清空允许列表时保留明确的空数组，不覆盖其他设置', () => {
    expect(webPatch(saved, { ...saved, enabled: false }, '', 'blocked.example')).toEqual({
        enabled: false,
        allowedHosts: [],
        blockedHosts: ['blocked.example']
    });
});
it('保存搜索服务保留原默认项，停用后顺延，删除最后一个服务关闭搜索', () => {
    const settings = { enabled: true, defaultId: 'b', strategy: 'fallback' as const, limit: 5 };
    const a = { kind: 'tavily' as const, name: 'A', id: 'a', endpoint: '', enabled: true };
    const b = { ...a, id: 'b', name: 'B' };
    expect(withProviders(settings, [a, b]).defaultId).toBe('b');
    expect(withProviders(settings, [a, { ...b, enabled: false }]).defaultId).toBe('a');
    expect(withProviders(settings, [])).toMatchObject({ enabled: false, defaultId: '' });
    expect(withProviders({ ...settings, enabled: false }, [a])).toMatchObject({ enabled: false, defaultId: 'a' });
});
it('内置搜索服务自动命名，重复添加时跳过已有编号', () => {
    expect(nextSearchName('brave', [])).toBe('Brave Search');
    expect(nextSearchName('zhipu', [])).toBe('智谱搜索');
    expect(nextSearchName('searxng', ['SearXNG', 'SearXNG 2'])).toBe('SearXNG 3');
});
