import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { KeyedSerialQueue } from '@/config/atomic-json';
// Write 与 Edit 共用实际路径队列，别名不能绕过同一文件的版本复核。
export const fileWrites = new KeyedSerialQueue();

/**
 * 受保护写入路径判定：即使在自动放行/危险模式下，也拒绝写入升权敏感位置——
 * 任何 `.git` / `.ssh` 目录内部（含 git hooks/config）、用户 `~/.ssh`、应用自身数据目录 `~/.zhuixun`。
 * 防「拿到可写权限 → 改 git hook / 写 SSH / 篡改应用配置」的越权。
 */
// 新文件没有 realpath，逐级解析已有父目录；悬空链接无法安全确认，拒绝跟随。
export function writeIdentity(target: string): string {
    const file = path.resolve(target);
    try {
        return fs.realpathSync.native(file);
    } catch (error) {
        if (
            (error as NodeJS.ErrnoException).code !== 'ENOENT' ||
            fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ||
            file === path.dirname(file)
        )
            throw error;
        return path.join(writeIdentity(path.dirname(file)), path.basename(file));
    }
}
export function isProtectedWrite(target: string, platform: NodeJS.Platform = process.platform): boolean {
    const fold = (s: string) => (platform === 'darwin' || platform === 'win32' ? s.toLowerCase() : s);
    return [path.resolve(target), writeIdentity(target)].some((file) => {
        const resolved = fold(file);
        const segs = resolved.split(path.sep);
        if (segs.includes('.git') || segs.includes('.ssh')) return true;
        const home = fold(os.homedir());
        const deny = [
            path.join(fold(writeIdentity(os.homedir())), '.zhuixun'),
            path.join(home, '.zhuixun'),
            path.join(home, '.ssh')
        ];
        return deny.some((d) => resolved === d || resolved.startsWith(d + path.sep));
    });
}

// host 允许普通软链，但只写入已核验的真实路径。检查点期间换文件或换链均拒绝。
// 复用 writeChecked 的无截断打开、句柄身份检查和独占创建。
export function hostWriteGuard(target: string, identity: string) {
    const before = fs.lstatSync(identity, { throwIfNoEntry: false });
    if (before && (!before.isFile() || before.nlink !== 1)) throw Error('拒绝写入硬链接或特殊文件');
    return {
        createOnly: !before,
        async check() {
            if (writeIdentity(target) !== identity || isProtectedWrite(target)) throw Error('写入路径已经变化');
            const current = fs.lstatSync(identity, { throwIfNoEntry: false });
            if (before && (before.dev !== current?.dev || before.ino !== current.ino))
                throw Error('写入前文件身份已变化');
        }
    };
}
