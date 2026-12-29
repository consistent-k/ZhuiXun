import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import { isPublicIp, WebAccessError, NonPublicResolution, type PinnedAddress } from '@/config/public-url';
export * from '@/config/public-url';

/**
 * 解析域名并校验所有 A/AAAA 记录，返回一个可钉死的公网地址。
 *
 * 关键：**任意一条记录落在内网即拒绝**（而不是只看第一条），否则攻击者可以用
 * 一条公网记录 + 一条内网记录做 DNS rebinding。调用方必须用返回的 address 建连，
 * 不能再次解析主机名。
 */
export async function resolvePublicAddress(host: string): Promise<PinnedAddress> {
    // URL.hostname 对 IPv6 字面量保留方括号（`[2606:...]`），解析与判定要用裸地址
    const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    const version = isIP(bare);
    if (version === 4 || version === 6) {
        if (!isPublicIp(bare)) throw new WebAccessError('BLOCKED_HOST', `拒绝访问非公网地址：${bare}`);
        return { address: bare, family: version };
    }

    let records: Array<{ address: string; family: number }>;
    try {
        records = await lookup(bare, { all: true, order: 'verbatim' });
    } catch {
        throw new WebAccessError('DNS_FAILED', `域名解析失败：${bare}`);
    }
    if (records.length === 0) throw new WebAccessError('DNS_FAILED', `域名没有可用地址：${bare}`);

    for (const record of records) {
        if (!isPublicIp(record.address)) {
            if (records.length === 1) throw new NonPublicResolution(bare, record.address);
            throw new WebAccessError('BLOCKED_HOST', `域名解析到非公网地址：${bare} -> ${record.address}`);
        }
    }

    const first = records[0];
    return { address: first.address, family: first.family === 6 ? 6 : 4 };
}
