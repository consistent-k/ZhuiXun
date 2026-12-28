import { createHash, randomUUID } from 'node:crypto';

import { tool, type ToolSet } from 'ai';

import { selected, type SearchConfig } from '@/config/search';
import { getWebSettings, searchConfig } from '@/config/settings-store';

import { querySchema, runProvider, type Hit, type Query } from './search-providers';

// 审批续跑可能重新装配工具。只有申请审批的这次调用能用当时的服务集合，变更设置后须重新派发。
const bindings = new Map<string, number>();
function key(session: string | undefined, id: string, stamp: string, input: unknown) {
    const query = querySchema.safeParse(input);
    if (!query.success) return '';
    return createHash('sha256')
        .update(JSON.stringify([session, id, stamp, query.data]))
        .digest('hex');
}
export function fingerprint(config: SearchConfig) {
    return JSON.stringify([config.revision, getWebSettings()]);
}
// 不同助手可能使用相同的 toolCallId。按已授权参数区分，同参数的并发调用逐次消费。
export function bindSearch(session: string | undefined, id: string, stamp: string, input: unknown) {
    const k = key(session, id, stamp, input);
    if (!k) return;
    if (bindings.size >= 512 && !bindings.has(k)) bindings.delete(bindings.keys().next().value!);
    bindings.set(k, (bindings.get(k) ?? 0) + 1);
}
const cache = new Map<string, { expires: number; hits: Hit[] }>();
export function rank(groups: Hit[][], limit: number) {
    const map = new Map<string, { hit: Hit; score: number }>();
    // 按各服务内排名做倒数排名融合，避免直接比较不同引擎的分数。
    for (const hits of groups)
        hits.forEach((hit, i) => {
            const entry = map.get(hit.url) ?? { hit: { ...hit, providers: [] as string[] }, score: 0 };
            entry.score += 1 / (61 + i);
            entry.hit.providers.push(...hit.providers);
            if (!entry.hit.snippet) entry.hit.snippet = hit.snippet;
            map.set(hit.url, entry);
        });
    return [...map.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((row) => row.hit);
}
export async function runSearch(config: SearchConfig, input: Query, session: string, signal?: AbortSignal) {
    const query = { ...input, limit: input.limit ?? config.limit };
    const providers = selected(config);
    const stamp = fingerprint(config);
    const current = () => {
        const now = searchConfig();
        const web = getWebSettings();
        return web.enabled && web.fetchEnabled && now?.enabled && stamp === fingerprint(now);
    };
    const run = async (p: (typeof providers)[number]) => {
        signal?.throwIfAborted();
        const id = JSON.stringify([session, stamp, p.id, query]);
        if (!current()) return { name: p.name, error: '配置已变更', cached: false, hits: undefined };
        const existing = cache.get(id);
        if (existing && existing.expires > Date.now()) return { name: p.name, hits: existing.hits, cached: true };
        const result = await runProvider(p, query, signal);
        if (result.hits && current()) {
            if (cache.size >= 128) cache.delete(cache.keys().next().value!);
            cache.set(id, { expires: Date.now() + 900000, hits: result.hits });
        }
        return { name: p.name, ...result, cached: false };
    };
    const rows: Awaited<ReturnType<typeof run>>[] = [];
    if (config.strategy === 'parallel') rows.push(...(await Promise.all(providers.map(run))));
    else
        for (const p of providers) {
            const result = await run(p);
            rows.push(result);
            // 空结果是一次有效检索，不向备用服务额外发送查询。访问策略拒绝也不能自动切换。
            if (result.hits || ['BLOCKED_HOST', 'INVALID_URL', '配置已变更'].includes(result.error ?? '')) break;
        }
    signal?.throwIfAborted();
    if (!current()) return { ok: false, message: '搜索配置已改变，请重新发起' };
    const errors = rows.flatMap((r) => (r.error ? [{ provider: r.name, error: r.error }] : []));
    const groups = rows.flatMap((r) => (r.hits ? [r.hits] : []));
    return {
        ok: groups.length > 0,
        results: rank(groups, query.limit),
        cached: rows.every((r) => r.cached),
        errors,
        providers: rows.map((r) => r.name),
        ...(!groups.length ? { message: errors.map((e) => e.provider + ' ' + e.error).join('，') || '搜索不可用' } : {})
    };
}
export function searchTools(sessionId?: string): ToolSet {
    const config = searchConfig();
    if (!config || !selected(config).length) return {};
    const scope = sessionId ?? randomUUID();
    return {
        WebSearch: tool({
            description:
                '搜索公开资料，只传查询和筛选条件。不要输入敏感内容。摘要仅作线索，另用 WebFetch 核实原始页面。默认返回 ' +
                config.limit +
                ' 项。',
            inputSchema: querySchema,
            execute: async (input, opts) => {
                const id = key(sessionId, opts.toolCallId, fingerprint(config), input);
                const count = bindings.get(id);
                if (!count) return { ok: false, message: '授权已变化，请重新发起搜索' };
                if (count === 1) bindings.delete(id);
                else bindings.set(id, count - 1);
                return runSearch(config, input, scope, opts.abortSignal);
            }
        })
    };
}
