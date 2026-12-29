import { createHash, randomUUID } from 'node:crypto';

import { tool, type ToolSet } from 'ai';

import { selected, type SearchConfig } from '@/config/search';
import { getWebSettings, searchConfig } from '@/config/settings-store';
import { canonicalWebUrl, searchResultUrl } from '@/platform/web/canonical';

import { querySchema, runProvider, type Hit, type Query } from './search-providers';
import type { ReaderOptions } from './web-reader';
import { reviewScope } from './web-scope';

// 审批续跑可能重新装配工具。只有申请审批的这次调用能用当时的服务集合，变更设置后须重新派发。
type Binding = { session?: string; expires: number; pending: boolean };
const bindings = new Map<string, Binding[]>();
function purge() {
    const now = Date.now();
    for (const [id, list] of bindings) {
        const live = list.filter((entry) => entry.expires > now);
        if (live.length) bindings.set(id, live);
        else bindings.delete(id);
    }
}
function consume(id: string, pending: boolean) {
    purge();
    const list = bindings.get(id);
    if (!list) return;
    const i = list.findIndex((entry) => entry.pending === pending);
    if (i < 0) return;
    const [entry] = list.splice(i, 1);
    if (!list.length) bindings.delete(id);
    return entry;
}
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
export function bindSearch(session: string | undefined, id: string, stamp: string, input: unknown, pending = false) {
    purge();
    const k = key(session, id, stamp, input);
    if (!k) return false;
    let total = 0,
        local = 0;
    for (const list of bindings.values()) {
        total += list.length;
        if (list[0].session === session) local += list.length;
    }
    // 不淘汰其他待确认请求。过载时拒绝新请求，避免批准之后才发现凭据丢失。
    if (total >= 1024 || local >= 64) return false;
    const list = bindings.get(k) ?? [];
    list.push({ session, pending, expires: Date.now() + (pending ? 30 * 60_000 : 60_000) });
    bindings.set(k, list);
    return true;
}
// 仅在服务端校验审批 id、原始入参与会话快照并消费审批后调用。
export function resolveSearchApproval(session: string | undefined, id: string, input: unknown, approved: boolean) {
    const config = searchConfig();
    if (!config) return;
    const stamp = fingerprint(config);
    const entry = consume(key(session, id, stamp, input), true);
    if (!entry || !approved) return;
    // 先消费待批凭据，压缩与工具装配完成后才开启一次性执行窗口。保留原指纹，不能转授给新配置。
    let used = false;
    return () => {
        if (used) return;
        used = true;
        bindSearch(session, id, stamp, input);
    };
}
const cache = new Map<string, { expires: number; hits: Hit[] }>();
export function rank(groups: Hit[][], limit: number) {
    const map = new Map<string, { hit: Hit; score: number }>();
    // 按各服务内排名做倒数排名融合，避免直接比较不同引擎的分数。
    for (const hits of groups)
        hits.forEach((hit, i) => {
            const id = canonicalWebUrl(hit.url);
            const entry = map.get(id) ?? {
                hit: { ...hit, url: searchResultUrl(hit.url), providers: [] as string[] },
                score: 0
            };
            if (hit.providers.some((name) => !entry.hit.providers.includes(name))) entry.score += 1 / (61 + i);
            entry.hit.providers = [...new Set([...entry.hit.providers, ...hit.providers])];
            if (hit.title.length > entry.hit.title.length) entry.hit.title = hit.title;
            if (!entry.hit.publishedAt && hit.publishedAt) entry.hit.publishedAt = hit.publishedAt;
            if (hit.snippet.length > entry.hit.snippet.length) entry.hit.snippet = hit.snippet;
            map.set(id, entry);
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
        return web.enabled && now?.enabled && stamp === fingerprint(now);
    };
    // 整次检索共用时限，排队和故障切换也计入，不再为每家服务重置。
    const timeout = AbortSignal.timeout(getWebSettings().timeoutMs);
    const budget = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const run = async (p: (typeof providers)[number]) => {
        signal?.throwIfAborted();
        const id = JSON.stringify([session, stamp, p.id, query]);
        if (!current()) return { name: p.name, error: '配置已变更', cached: false, hits: undefined };
        const existing = cache.get(id);
        if (existing && existing.expires > Date.now())
            return { name: p.name, hits: existing.hits, cached: true, error: undefined };
        const result = await new Promise<Awaited<ReturnType<typeof runProvider>>>((resolve, reject) => {
            const cancel = () => resolve({ error: 'TIMEOUT' });
            if (budget.aborted) return cancel();
            budget.addEventListener('abort', cancel, { once: true });
            runProvider(p, query, budget)
                .then(resolve, reject)
                .finally(() => budget.removeEventListener('abort', cancel));
        });
        if (result.hits?.length && current()) {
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
            // 仅在显式配置故障切换时继续。每个备用目标仍独立执行域名、DNS 与重定向校验。
            if (
                budget.aborted ||
                (result.hits && (result.hits.length > 0 || !query.includeDomains?.length)) ||
                result.error === '配置已变更'
            )
                break;
        }
    signal?.throwIfAborted();
    if (!current()) return { ok: false, message: '搜索配置已改变，请重新发起' };
    const errors = rows.flatMap((r) => (r.error ? [{ provider: r.name, error: r.error }] : []));
    const groups = rows.flatMap((r) => (r.hits ? [r.hits] : []));
    return {
        ok: groups.length > 0,
        results: rank(groups, query.limit),
        limitations: providers
            .filter((p) => rows.some((r) => r.name === p.name))
            .flatMap((p) => {
                const fields: string[] = [];
                if (query.language && !['brave', 'searxng'].includes(p.kind)) fields.push('language');
                if (query.timeRange && p.kind === 'custom') fields.push('timeRange');
                if (['custom', 'searxng'].includes(p.kind)) fields.push('limit 仅本地截取');
                return fields.length ? [{ provider: p.name, notSent: fields }] : [];
            }),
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
                '搜索公开资料，返回 limitations 列出未下发的筛选条件，不得视为已生效。不要输入敏感内容。摘要仅作线索，另用 WebFetch 核实原始页面。默认返回 ' +
                config.limit +
                ' 项。',
            inputSchema: querySchema,
            execute: async (input, opts) => {
                const id = key(sessionId, opts.toolCallId, fingerprint(config), input);
                if (!consume(id, false)) return { ok: false, message: '授权已变化，请重新发起搜索' };
                return runSearch(config, input, (opts as ReaderOptions)[reviewScope] ?? scope, opts.abortSignal);
            }
        })
    };
}
