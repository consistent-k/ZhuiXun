import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { writeJsonAtomic } from '@/config/atomic-json';
import { ZHUIXUN_HOME } from '@/config/paths';

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    } catch (error) {
        // 只有 ESRCH 证明进程已退出，权限不足时仍视为占用。
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
        if ((error as NodeJS.ErrnoException).code === 'EPERM') return true;
        throw error;
    }
}

export async function claimBackendInstance() {
    const directory = path.join(ZHUIXUN_HOME, 'runtime');
    const claims = path.join(directory, 'backend-claims');
    const legacyLock = path.join(directory, 'backend.lock');
    const descriptor = path.join(directory, 'backend.json');
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });

    const legacyOwner = await fs.readFile(legacyLock, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
    });
    if (legacyOwner !== undefined) {
        const pid = Number(legacyOwner);
        if (!Number.isSafeInteger(pid) || pid <= 0 || isAlive(pid)) {
            throw new Error('旧版 追寻 后端锁仍被占用，请检查 runtime/backend.lock');
        }
        await fs.rm(legacyLock, { force: true });
    }

    const name = `${process.pid}-${randomUUID()}`;
    const claim = path.join(claims, name);
    const busy = () =>
        Object.assign(new Error('已有追寻后端正在启动或运行，请稍后重试'), { code: 'ZHUIXUN_BACKEND_BUSY' });

    // 兼容旧版声明。只回收确认已退出进程的唯一目录，不能递归删除公共目录中的新声明。
    const entries = await fs.readdir(claims).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return [];
    });
    for (const entry of entries) {
        const match = /^(\d+)-[a-f0-9-]+$/.exec(entry);
        const pid = Number(match?.[1]);
        if (!Number.isSafeInteger(pid) || pid <= 0)
            throw new Error('后端实例目录中有未知声明，请检查 runtime/backend-claims');
        if (isAlive(pid)) throw busy();
        await fs.rm(path.join(claims, entry), { recursive: true, force: true });
    }

    // 两个启动者先各自登记再扫描会互相拒绝。先在同一文件系统准备非空目录，
    // 再原子改名，只有一个进程能占用目标，后到者无法覆盖非空目录。
    const staged = path.join(directory, '.backend-' + name);
    await fs.mkdir(path.join(staged, name), { recursive: true, mode: 0o700 });
    try {
        // Windows 不能直接替换空目录。rmdir 只会移除空目录，不会移除竞选成功者。
        await fs.rmdir(claims).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
        });
        await fs.rename(staged, claims);
    } catch (error) {
        await fs.rm(staged, { recursive: true, force: true });
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOTEMPTY' || code === 'EEXIST') throw busy();
        if (code === 'EPERM' && (await fs.readdir(claims).catch(() => [])).length) throw busy();
        throw error;
    }

    let releasing: Promise<void> | undefined;
    async function release() {
        await fs.rm(descriptor, { force: true });
        await fs.rm(claim, { recursive: true, force: true });
    }
    return {
        publish: (port: number, instanceId?: string) =>
            writeJsonAtomic(descriptor, { protocol: 1, pid: process.pid, port, instanceId }, { mode: 0o600 }),
        // 迟到的重复关闭不能清除下一实例刚发布的连接信息。
        release: () => (releasing ??= release())
    };
}
