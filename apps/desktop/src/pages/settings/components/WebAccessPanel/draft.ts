import type { SearchKind, SearchSettingsInput } from '@zhuixun/shared';

import type { WebSettingsPatch, WebSettingsView } from '@/services';

function parseHosts(text: string) {
    return text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
}

// 只提交修改项，避免换算显示单位或其他窗口更新时无意覆盖未编辑的设置。
export function webPatch(
    saved: WebSettingsView,
    form: WebSettingsView,
    allowedText: string,
    blockedText: string
): WebSettingsPatch {
    const current = { ...form, allowedHosts: parseHosts(allowedText), blockedHosts: parseHosts(blockedText) };
    return Object.fromEntries(
        Object.entries(current).filter(([key, value]) => {
            const previous = saved[key as keyof WebSettingsView];
            return Array.isArray(value) ? JSON.stringify(previous) !== JSON.stringify(value) : previous !== value;
        })
    );
}

// 编辑、删除与默认服务变更一次提交，避免出现已启用却没有有效默认项的中间状态。
export function withProviders(
    settings: Omit<SearchSettingsInput, 'providers'>,
    providers: SearchSettingsInput['providers']
): SearchSettingsInput {
    const active = providers.filter((p) => p.enabled);
    const defaultId = active.find((p) => p.id === settings.defaultId)?.id ?? active[0]?.id ?? '';
    return { ...settings, providers, defaultId, enabled: settings.enabled && !!defaultId };
}

export const labels: Record<SearchKind, string> = {
    tavily: 'Tavily',
    brave: 'Brave Search',
    zhipu: '智谱搜索',
    exa: 'Exa',
    searxng: 'SearXNG',
    custom: '自定义 API'
};

// 同一服务商可以配置多个账号，自动区分名称，避免重复名称被后端拒绝。
export function nextSearchName(kind: SearchKind, names: string[]) {
    const label = labels[kind];
    let name = label;
    for (let i = 2; names.includes(name); i++) name = label + ' ' + i;
    return name;
}
