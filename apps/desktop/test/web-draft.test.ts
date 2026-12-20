import { expect, it } from 'vitest';

import { webPatch } from '@/pages/settings/components/WebAccessPanel/draft';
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
