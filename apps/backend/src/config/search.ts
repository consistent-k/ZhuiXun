import { randomUUID } from 'node:crypto';

import type { SearchKind, SearchSettingsInput, SearchSettingsView } from '@zhuixun/shared';
import { z } from 'zod';

import { parseAndValidateUrl } from './public-url';

export const endpoints: Partial<Record<SearchKind, string>> = {
    tavily: 'https://api.tavily.com/search',
    brave: 'https://api.search.brave.com/res/v1/web/search',
    zhipu: 'https://open.bigmodel.cn/api/paas/v4/web_search',
    exa: 'https://api.exa.ai/search'
};
const path = z
    .string()
    .trim()
    .max(120)
    .regex(/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/)
    .refine((v) => !v.split('.').some((k) => ['__proto__', 'prototype', 'constructor'].includes(k)));
const mapping = z.object({
    method: z.enum(['GET', 'POST']),
    auth: z.enum(['none', 'bearer', 'x-api-key']),
    queryField: path.refine((v) => !v.includes('.')),
    resultsPath: path,
    url: path,
    title: path,
    snippet: path
});
const schema = z.object({
    enabled: z.boolean(),
    strategy: z.enum(['single', 'fallback', 'parallel']),
    defaultId: z.string().max(64),
    limit: z.number().int().min(1).max(10),
    providers: z
        .array(
            z.object({
                id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
                kind: z.enum(['tavily', 'brave', 'zhipu', 'exa', 'searxng', 'custom']),
                name: z
                    .string()
                    .trim()
                    .min(1)
                    .max(60)
                    .regex(/^[^\r\n]+$/),
                enabled: z.boolean(),
                endpoint: z.string().trim().max(2048),
                mapping: mapping.optional(),
                apiKey: z
                    .string()
                    .trim()
                    .max(2048)
                    .regex(/^[\x21-\x7e]*$/)
                    .optional()
            })
        )
        .max(8)
});
export type SearchConfig = SearchSettingsInput & { revision: string };
export type Provider = SearchConfig['providers'][number];
export function needsKey(p: Provider) {
    return p.kind === 'custom' ? p.mapping?.auth !== 'none' : p.kind !== 'searxng';
}
export function normalizeSearch(input: unknown, old?: SearchConfig): SearchConfig {
    const result = schema.safeParse(input);
    if (!result.success) throw Error('检查服务名称、密钥、映射路径和结果数量，最多添加 8 个服务');
    const data = result.data;
    const ids = new Set<string>(),
        names = new Set<string>();
    for (const p of data.providers) {
        if (ids.has(p.id) || names.has(p.name)) throw Error('服务名称或编号重复');
        ids.add(p.id);
        names.add(p.name);
        const fixed = endpoints[p.kind];
        if (fixed) p.endpoint = fixed;
        else {
            const url = URL.parse(p.endpoint);
            if (!url || url.protocol !== 'https:' || url.username || url.password || /[?#\s]/.test(p.endpoint))
                throw Error('请填写不含凭据、查询参数或片段的 HTTPS 接口地址');
            // 复用运行时静态公网策略，保存配置时不发起 DNS 请求。
            try {
                p.endpoint = parseAndValidateUrl(url.href, { allowedHosts: [], blockedHosts: [] }).href;
            } catch {
                throw Error('请使用公网 HTTPS 地址及允许的端口（80、443）');
            }
        }
        if (p.kind === 'custom' && !p.mapping) throw Error('缺少自定义接口映射');
        if (p.kind !== 'custom') delete p.mapping;
        const prev = old?.providers.find((x) => x.id === p.id);
        // 只允许同一服务、同一端点和鉴权方式沿用旧密钥，避免修改地址后转发凭据。
        if (!needsKey(p)) delete p.apiKey;
        else {
            if (
                !p.apiKey &&
                prev?.kind === p.kind &&
                prev.endpoint === p.endpoint &&
                prev.mapping?.auth === p.mapping?.auth
            )
                p.apiKey = prev.apiKey;
            if (!p.apiKey) throw Error('请填写密钥，更换接口或鉴权方式后需重新填写');
        }
    }
    // 沿用已存密钥后再比较，避免空输入绕过重复计费检查。
    const unique = new Set(data.providers.map((p) => JSON.stringify([p.endpoint.replace(/\/+$/, ''), p.apiKey])));
    if (unique.size !== data.providers.length) throw Error('同一搜索服务和密钥不能重复添加');
    if (data.enabled && !data.providers.some((p) => p.id === data.defaultId && p.enabled))
        throw Error('请先启用并选择默认搜索服务');
    return { ...data, revision: randomUUID() };
}
export function searchView(config?: SearchConfig): SearchSettingsView {
    if (!config) return { revision: '', enabled: false, strategy: 'single', defaultId: '', limit: 5, providers: [] };
    const { enabled, strategy, defaultId, limit, providers } = config;
    return {
        enabled,
        strategy,
        revision: config.revision,
        defaultId,
        limit,
        providers: providers.map(({ apiKey, ...p }) => ({ ...p, configured: !!apiKey }))
    };
}
export function selected(config?: SearchConfig) {
    if (!config?.enabled) return [];
    const first = config.providers.find((p) => p.id === config.defaultId && p.enabled);
    if (!first) return [];
    return config.strategy === 'single'
        ? [first]
        : [first, ...config.providers.filter((p) => p.enabled && p !== first)];
}
