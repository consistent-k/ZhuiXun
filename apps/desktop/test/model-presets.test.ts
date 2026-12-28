import { it, expect } from 'vitest';

import { groups, presets, workspaceURL, presetName } from '@/components/ModelConnection/presets';
import { localEndpoint, validEndpoint } from '@/utils/provider-endpoint';
it('每个预设名称唯一，接口使用 HTTPS 或本机回环，密钥入口与请求地址独立', () => {
    const entries = groups.flatMap((g) => g.options);
    expect(new Set(entries.map((e) => e.value)).size).toBe(presets.length);
    for (const p of presets.filter((x) => x.name)) {
        const url = p.name === 'Bailian' ? workspaceURL('ws-demo') : p.baseURL;
        expect(validEndpoint(url)).toBe(true);
        expect(p.docs).toMatch(/^https:/);
        if (p.group === '本地') expect(localEndpoint(p.kind, url)).toBe(true);
        else {
            expect(url).toMatch(/^https:/);
            expect(p.portal).toMatch(/^https:/);
        }
    }
    expect(presets.find((p) => p.name === 'Qianfan')).toMatchObject({
        baseURL: 'https://qianfan.baidubce.com/v2',
        kind: 'openai-compatible'
    });
    expect(workspaceURL('a.example/path')).toBe('');
    expect(presetName('Qianfan', ['Qianfan'])).toBe('Qianfan-2');
    expect(localEndpoint('openai-compatible', 'http://localhost.evil.test')).toBe(false);
    expect(localEndpoint('openai', 'http://localhost')).toBe(false);
});
