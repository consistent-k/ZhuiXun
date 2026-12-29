import fsp from 'node:fs/promises';

import dayjs from 'dayjs';

import { paths } from '@/config/paths';
import { createLogger } from '@/platform/logging/index';

const log = createLogger('WebAudit');

// 自定义签名键名不可枚举。只记录请求路径与参数名，不保留参数值、用户信息和片段。
export function maskUrl(raw: string) {
    const url = URL.parse(raw);
    if (!url || !['http:', 'https:'].includes(url.protocol)) return '[invalid URL]';
    url.username = '';
    url.password = '';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, '***');
    return url.href;
}

function hostOf(raw: string): string {
    try {
        return new URL(raw).host;
    } catch {
        return '';
    }
}

export interface WebAuditEntry {
    tool: 'WebFetch' | 'WebSearch';
    url: string;
    host?: string;
    /** HTTP 状态码（成功或 HTTP_ERROR 时）。 */
    status?: number;
    /** 实际读取的字节数（解压后）。 */
    bytes?: number;
    /** 耗时（毫秒）。 */
    ms: number;
    ok: boolean;
    errorCode?: string;
    truncated?: boolean;
}

/**
 * 追加写 Web 审计。与 shell 审计同样串行化，写失败只告警——
 * 审计不该让模型的一次抓取失败。
 */
let auditChain: Promise<void> = Promise.resolve();
let auditDirReady: Promise<void> | undefined;

export function recordWebAudit(entry: WebAuditEntry): void {
    const record = {
        ts: dayjs().toISOString(),
        ...entry,
        url: maskUrl(entry.url),
        host: entry.host ?? hostOf(entry.url)
    };
    const line = `${JSON.stringify(record)}\n`;

    auditChain = auditChain
        .then(async () => {
            auditDirReady ??= fsp.mkdir(paths.auditDir(), { recursive: true }).then(() => undefined);
            await auditDirReady;
            await fsp.appendFile(paths.webAuditFile(), line, 'utf8');
        })
        .catch((error: unknown) => {
            log.warn('Web 审计写入失败', { err: error });
        });
}

export function flushWebAudit(): Promise<void> {
    return auditChain;
}
