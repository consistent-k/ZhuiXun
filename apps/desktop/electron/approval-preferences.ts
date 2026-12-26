import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { ApprovalMode } from '@zhuixun/shared';
import type { safeStorage } from 'electron';

// 仅保存原生确认过的决定，不能信任渲染层缓存或历史轮次。凭证始终由当前进程重新签发。
export function approvalPreferences(
    root: string,
    vault: Pick<typeof safeStorage, 'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'>
) {
    const dir = path.join(root, 'conversation-permissions');
    const file = (id: string) => path.join(dir, createHash('sha256').update(id).digest('hex'));
    // 等待系统密钥时用户可能切换模式或删除会话，旧的读写都不能重新授予权限。
    const changes = new Map<string, symbol>();
    function forget(ids?: readonly string[]) {
        if (!ids) {
            changes.clear();
            rmSync(dir, { force: true, recursive: true });
        } else
            for (const id of ids) {
                changes.delete(id);
                rmSync(file(id), { force: true });
            }
    }
    async function read(id: string): Promise<ApprovalMode> {
        try {
            const bytes = readFileSync(file(id));
            if (bytes.toString() === 'auto-review') return 'auto-review';
            const version = changes.get(id) ?? Symbol();
            changes.set(id, version);
            if (
                (await vault.isAsyncEncryptionAvailable()) &&
                (await vault.decryptStringAsync(bytes)).result === JSON.stringify(['full-access', id]) &&
                changes.get(id) === version
            )
                return 'full-access';
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('会话权限无法还原，已回退为请求批准');
        }
        return 'ask';
    }
    async function write(id: string, mode: ApprovalMode) {
        if (mode === 'ask') return forget([id]);
        const version = Symbol();
        changes.set(id, version);
        if (mode === 'full-access' && !(await vault.isAsyncEncryptionAvailable()))
            throw new Error('系统安全存储不可用');
        const data = mode === 'full-access' ? await vault.encryptStringAsync(JSON.stringify([mode, id])) : mode;
        if (changes.get(id) !== version) throw Error('会话权限已变更');
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const tmp = path.join(dir, randomUUID());
        try {
            writeFileSync(tmp, data, { mode: 0o600, flag: 'wx' });
            renameSync(tmp, file(id));
        } finally {
            rmSync(tmp, { force: true });
        }
    }
    return { read, write, forget };
}
