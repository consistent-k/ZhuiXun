import dayjs from 'dayjs';
import { z } from 'zod';

import type { Provider } from '@/config/search';
import { getWebSettings, searchConfig } from '@/config/settings-store';
import { recordWebAudit } from '@/platform/web/audit';
import { requestUrl } from '@/platform/web/fetcher';
import { WebAccessError } from '@/platform/web/url-policy';

export const querySchema = z.object({
    query: z.string().trim().min(1).max(500),
    limit: z.number().int().min(1).max(10).optional(),
    language: z
        .string()
        .trim()
        .regex(/^[a-z]{2}(-[a-zA-Z]{2})?$/)
        .optional()
        .describe('语言偏好，如 zh 或 en'),
    timeRange: z.enum(['day', 'week', 'month', 'year']).optional().describe('服务支持时优先检索此时间范围'),
    includeDomains: z
        .array(
            z
                .string()
                .trim()
                .toLowerCase()
                .max(253)
                .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)
        )
        .max(10)
        .optional()
});
export type Query = z.infer<typeof querySchema>;
export type Hit = { url: string; title: string; snippet: string; publishedAt?: string; providers: string[] };
interface Plan {
    params: Record<string, unknown>;
    header?: string;
    post?: boolean;
    path?: string;
    url?: string;
    title?: string;
    snippet?: string;
}
function plan(p: Provider, { query, limit, language, timeRange, includeDomains }: Query): Plan {
    if (includeDomains?.length && (p.kind === 'brave' || (p.kind === 'zhipu' && includeDomains.length > 1))) limit = 10;
    const lang = language?.split('-')[0];
    switch (p.kind) {
        case 'brave':
            return {
                params: {
                    q: query,
                    count: limit,
                    search_lang:
                        lang === 'zh' ? (/^zh-(tw|hk|mo)$/i.test(language ?? '') ? 'zh-hant' : 'zh-hans') : lang,
                    freshness: timeRange && { day: 'pd', week: 'pw', month: 'pm', year: 'py' }[timeRange]
                },
                header: 'X-Subscription-Token',
                path: 'web.results',
                snippet: 'description'
            };
        case 'tavily':
            return {
                params: {
                    query,
                    max_results: limit,
                    time_range: timeRange,
                    include_domains: includeDomains?.length ? includeDomains : undefined,
                    include_published_date: true
                },
                post: true,
                header: 'Authorization'
            };
        case 'zhipu':
            return {
                params: {
                    search_query: query,
                    count: limit,
                    search_engine: 'search_std',
                    search_intent: false,
                    search_domain_filter: includeDomains?.length === 1 ? includeDomains[0] : undefined,
                    search_recency_filter: timeRange
                        ? { day: 'oneDay', week: 'oneWeek', month: 'oneMonth', year: 'oneYear' }[timeRange]
                        : undefined
                },
                header: 'Authorization',
                post: true,
                path: 'search_result',
                url: 'link'
            };
        case 'exa':
            return {
                params: {
                    query,
                    numResults: limit,
                    startPublishedDate: timeRange ? dayjs().subtract(1, timeRange).toISOString() : undefined,
                    includeDomains: includeDomains?.length ? includeDomains : undefined,
                    contents: { highlights: true }
                },
                header: 'x-api-key',
                post: true,
                snippet: 'highlights'
            };
        case 'searxng':
            return { params: { q: query, format: 'json', language, time_range: timeRange } };
        case 'custom': {
            const m = p.mapping!;
            return {
                params: { [m.queryField]: query },
                post: m.method === 'POST',
                header: m.auth === 'bearer' ? 'Authorization' : m.auth === 'x-api-key' ? 'x-api-key' : undefined,
                path: m.resultsPath,
                url: m.url,
                title: m.title,
                snippet: m.snippet
            };
        }
    }
}
function get(data: unknown, path: string): unknown {
    for (const key of path.split('.')) {
        if (!data || typeof data !== 'object' || !Object.hasOwn(data, key)) return;
        data = (data as Record<string, unknown>)[key];
    }
    return data;
}
function clean(value: unknown, size: number) {
    const text = Array.isArray(value) ? value.filter((v) => typeof v === 'string').join(' ') : value;
    return typeof text === 'string'
        ? text
              .slice(0, size * 2)
              .replace(/<\/?(?:strong|b|em)>/gi, '')
              .trim()
              .slice(0, size)
        : '';
}
export function parseHits(data: unknown, p: Provider, q: Query) {
    const map = plan(p, q);
    const rows = get(data, map.path ?? 'results');
    if (!Array.isArray(rows)) throw Error('格式');
    const hits: Hit[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
        const raw = get(row, map.url ?? 'url');
        if (typeof raw !== 'string' || raw.length > 2048) continue;
        const url = URL.parse(raw);
        if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue;
        url.hash = '';
        if (
            q.includeDomains?.length &&
            !q.includeDomains.some((d) => url.hostname === d || url.hostname.endsWith('.' + d))
        ) {
            continue;
        }
        if (seen.has(url.href)) continue;
        seen.add(url.href);
        const publishedAt = clean(
            get(row, 'publishedDate') ?? get(row, 'published_date') ?? get(row, 'publish_date') ?? get(row, 'page_age'),
            64
        );
        hits.push({
            url: url.href,
            title: clean(get(row, map.title ?? 'title'), 180),
            snippet: clean(get(row, map.snippet ?? 'content'), 400),
            ...(publishedAt ? { publishedAt } : {}),
            providers: [p.name]
        });
        if (hits.length >= (q.limit ?? 10)) break;
    }
    if (rows.length && !hits.length && !q.includeDomains?.length) throw Error('映射');
    return hits;
}
export async function runProvider(p: Provider, q: Query, signal?: AbortSignal) {
    const start = Date.now();
    const audit = { tool: 'WebSearch' as const, url: p.endpoint };
    try {
        const { params, header, post } = plan(p, q);
        const target = new URL(p.endpoint);
        if (!post)
            for (const [k, v] of Object.entries(params)) if (v !== undefined) target.searchParams.set(k, String(v));
        const headers: Record<string, string> = {};
        if (header) {
            if (!p.apiKey) throw Error();
            headers[header] = (header === 'Authorization' ? 'Bearer ' : '') + p.apiKey;
        }
        const web = getWebSettings();
        const revision = searchConfig()?.revision;
        const current = () =>
            searchConfig()?.revision === revision && JSON.stringify(web) === JSON.stringify(getWebSettings());
        const { allowedHosts, blockedHosts, proxyUrl, timeoutMs, maxBytes } = web;
        const response = await requestUrl(
            target.href,
            {
                allowedHosts,
                blockedHosts,
                proxyUrl,
                timeoutMs,
                maxBytes,
                accept: 'application/json',
                api: { current, headers, body: post ? JSON.stringify(params) : undefined }
            },
            signal
        );
        const data = JSON.parse(response.body.toString('utf8'));
        const hits = parseHits(data, p, q);
        // 自定义服务可能回显请求信息。密钥、响应体和请求头不进入错误信息。
        if (p.apiKey && JSON.stringify(hits).includes(p.apiKey)) throw Error();
        recordWebAudit({
            ...audit,
            status: response.status,
            ms: Date.now() - start,
            ok: true,
            bytes: response.bytesRead
        });
        return { hits };
    } catch (e) {
        const error = e instanceof WebAccessError ? (e.status ? 'HTTP ' + e.status : e.code) : '接口或结果映射异常';
        recordWebAudit({ ...audit, ms: Date.now() - start, ok: false, errorCode: error });
        signal?.throwIfAborted();
        return { error };
    }
}
