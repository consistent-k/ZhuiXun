import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';

import type { UpdateInfo } from 'electron-updater';

import type { UpdateFeed } from './update-channels.ts';

export function macAsset(info: Pick<UpdateInfo, 'version' | 'files'>, feed: UpdateFeed, arch = process.arch) {
    // 清单只提供摘要和大小，不能指定下载主机或本地路径。
    if (feed.provider !== 'github' || !/^\d+\.\d+\.\d+$/.test(info.version)) return;
    const name = `ZhuiXun-${info.version}-${arch}.dmg`;
    const file = info.files?.find((f) => f.url === name);
    if (!file?.size || !Number.isSafeInteger(file.size) || file.size < 1 || !/^[a-zA-Z0-9+/]{86}==$/.test(file.sha512))
        return;
    return {
        name,
        size: file.size,
        sha512: file.sha512,
        url: `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${info.version}/${name}`
    };
}
type Asset = NonNullable<ReturnType<typeof macAsset>>;
export async function verifyDmg(path: string, asset: Asset, signal?: AbortSignal) {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size !== asset.size) throw Error('安装包大小不匹配，请重新下载');
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
    if (hash.digest('base64') !== asset.sha512) throw Error('安装包校验失败，请重新下载');
}

export async function downloadDmg(
    asset: Asset,
    root: string,
    signal: AbortSignal,
    progress: (transferred: number, speed: number) => void,
    request: (url: string, init: { signal: AbortSignal; credentials: 'omit' }) => Promise<Response>
) {
    const dir = await mkdtemp(join(root, 'ZhuiXun-'));
    const path = join(dir, asset.name);
    const part = path + '.part';
    try {
        const response = await request(asset.url, { signal, credentials: 'omit' });
        // Electron net.fetch 在成功响应中也可能返回空 URL。请求地址由内置 HTTPS 渠道生成，文件须另行校验。
        if (!response.ok || !response.body || (response.url && !response.url.startsWith('https://')))
            throw Error('无法下载安装包，HTTP ' + response.status);
        const reader = response.body.getReader();
        let received = 0,
            last = 0,
            time = Date.now();
        async function* chunks() {
            try {
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    received += value.byteLength;
                    if (received > asset.size) throw Error('安装包超过预期大小');
                    yield value;
                    const now = Date.now();
                    if (now - time >= 250 || received === asset.size) {
                        progress(received, ((received - last) * 1000) / Math.max(1, now - time));
                        last = received;
                        time = now;
                    }
                }
            } finally {
                await reader.cancel().catch(() => {});
            }
        }
        await pipeline(chunks(), createWriteStream(part, { flags: 'wx', mode: 0o600 }), { signal });
        await verifyDmg(part, asset, signal);
        // 主进程直接写入的文件也要保留 macOS 对网络下载的安全检查。
        await promisify(execFile)(
            '/usr/bin/xattr',
            ['-w', 'com.apple.quarantine', `0083;${Math.floor(Date.now() / 1000).toString(16)};ZhuiXun;`, part],
            { signal }
        );
        await rename(part, path);
        signal.throwIfAborted();
        return path;
    } catch (error) {
        await rm(dir, { recursive: true, force: true });
        throw error;
    }
}
