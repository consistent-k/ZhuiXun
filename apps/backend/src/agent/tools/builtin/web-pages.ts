import { createHash, randomUUID } from 'node:crypto';

import type { WebSettingsView } from '@zhuixun/shared';

import { WebAccessError, fetchReadablePage, type ReadablePage } from '@/platform/web';

// 会话间不共享网页，所有会话合计受 LRU 限制；缓存中不保存模型答案。
const pages = new Map<string, { page: ReadablePage; expires: number }>();
const jobs = new Map<string, { promise: Promise<ReadablePage>; controller: AbortController; consumers: number }>();
let chars = 0;
function remove(key: string) {
    const entry = pages.get(key);
    if (entry) {
        chars -= entry.page.content.length;
        pages.delete(key);
    }
}
const TTL = 15 * 60_000;
const SIZE = 16 * 1024 * 1024;
export function pageLoader(scope: string = randomUUID(), sameOriginOnly = false) {
    return async (url: string, settings: WebSettingsView, refresh = false, signal?: AbortSignal) => {
        signal?.throwIfAborted();
        const { allowedHosts, blockedHosts, proxyUrl, timeoutMs, maxBytes } = settings;
        const policy = {
            ...(sameOriginOnly ? { sameOriginOnly } : {}),
            allowedHosts,
            blockedHosts,
            proxyUrl,
            timeoutMs,
            maxBytes
        };
        const key = createHash('sha256')
            .update(JSON.stringify([scope, URL.parse(url)?.href.split('#')[0] ?? url, policy]))
            .digest('hex');
        const entry = pages.get(key);
        if (entry && !refresh) {
            remove(key);
            if (!refresh && entry.expires > Date.now()) {
                pages.set(key, entry);
                chars += entry.page.content.length;
                return { ...entry.page, url, cached: true };
            }
        }
        // 强制刷新单独启动，只有最新请求能替换缓存，失败时保留上次成功结果。
        let job = refresh ? undefined : jobs.get(key);
        if (!job) {
            // 截断在每次读取时完成。底层仍执行解压后字节限制、超时和重定向检查。
            const controller = new AbortController();
            const promise = fetchReadablePage(url, {
                ...policy,
                signal: controller.signal,
                maxChars: Number.MAX_SAFE_INTEGER
            })
                .then((page) => {
                    // HTTP 200 的人机验证或空搜索壳不能进入正文缓存与阅读器。
                    const title = page.title?.trim() ?? '';
                    if (
                        /^(?:(?:mojeek|duckduckgo)\s*[-|:]\s*)?(?:captcha|verify you are human|just a moment\.{3})(?:\s*[-|:]\s*(?:mojeek|duckduckgo))?$/i.test(
                            title
                        ) &&
                        /html/i.test(page.contentType)
                    )
                        throw new WebAccessError('CHALLENGE', '网页要求人机验证，请换用可访问的来源');
                    if (
                        /(^|\.)duckduckgo\.com$/i.test(URL.parse(page.finalUrl || url)?.hostname ?? '') &&
                        !page.content.replace(/!?\[\s*(?:duckduckgo)?\s*\]\([^)]+\)/gi, '').trim()
                    )
                        throw new WebAccessError('EMPTY_CONTENT', '搜索页没有可读结果');
                    if (jobs.get(key) === job && !controller.signal.aborted && page.content.length <= SIZE) {
                        remove(key);
                        while (pages.size >= 64 || chars + page.content.length > SIZE)
                            remove(pages.keys().next().value!);
                        pages.set(key, { page, expires: Date.now() + TTL });
                        chars += page.content.length;
                    }
                    return page;
                })
                .finally(() => {
                    if (jobs.get(key) === job) jobs.delete(key);
                });
            job = { promise, controller, consumers: 0 };
            jobs.set(key, job);
        }
        job.consumers++;
        // 取消一个消费者不能中断其他助手共享的下载。
        let abort: (() => void) | undefined;
        try {
            const page = await (signal
                ? Promise.race([
                      job.promise,
                      new Promise<never>((_, reject) => {
                          abort = () => reject(signal.reason);
                          signal.addEventListener('abort', abort, { once: true });
                      })
                  ])
                : job.promise);
            return { ...page, url, cached: false };
        } finally {
            if (abort) signal?.removeEventListener('abort', abort);
            if (--job.consumers === 0 && !job.controller.signal.aborted && signal?.aborted) {
                if (jobs.get(key) === job) jobs.delete(key);
                job.controller.abort();
            }
        }
    };
}
