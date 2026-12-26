import { copyFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, vi } from 'vitest';

import { approvalPreferences } from '../electron/approval-preferences';

const vault = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (s: string) => Buffer.from(s).reverse(),
    decryptStringAsync: async (b: Buffer) => ({ result: Buffer.from(b).reverse().toString(), shouldReEncrypt: false })
};

it('重启恢复已选权限，切换和删除后不重新授权，新会话默认请求批准', async ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'zx-approval-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const open = () => approvalPreferences(root, vault);
    await open().write('one', 'full-access');
    await open().write('two', 'auto-review');
    expect(await open().read('one')).toBe('full-access');
    expect(await open().read('two')).toBe('auto-review');
    expect(await open().read('new')).toBe('ask');
    await open().write('one', 'auto-review');
    expect(await open().read('one')).toBe('auto-review');
    await open().write('one', 'ask');
    expect(await open().read('one')).toBe('ask');
    await open().write('one', 'full-access');
    open().forget(['one']);
    expect(await open().read('one')).toBe('ask');
    expect(await open().read('two')).toBe('auto-review');
    open().forget();
    expect(await open().read('two')).toBe('ask');
});

it('复制或伪造授权、系统安全存储不可用时不能恢复完全访问', async ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'zx-approval-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const store = approvalPreferences(root, vault);
    const dir = join(root, 'conversation-permissions');
    await store.write('one', 'full-access');
    const name = readdirSync(dir)[0];
    await store.write('two', 'auto-review');
    const other = readdirSync(dir).find((f) => f !== name)!;
    copyFileSync(join(dir, name), join(dir, other));
    expect(await store.read('two')).toBe('ask');
    const locked = approvalPreferences(root, { ...vault, isAsyncEncryptionAvailable: async () => false });
    expect(await locked.read('one')).toBe('ask');
    await expect(locked.write('two', 'full-access')).rejects.toThrow();
    writeFileSync(join(dir, name), 'full-access');
    expect(await store.read('one')).toBe('ask');
});

it('权限菜单和首条请求并发恢复只签发一次', async () => {
    const restore = vi.fn(async () => ({ mode: 'full-access', grant: 'temporary' }));
    vi.doMock('@/utils/request', () => ({ desktopApprovalBridge: () => ({ restore }) }));
    const setApproval = vi.fn();
    vi.doMock('@/stores/chatStore', () => ({
        useChatStore: { getState: () => ({ approvalById: {}, currentConversationId: 'one', setApproval }) }
    }));
    const { restoreApproval } = await import('@/stores/restoreApproval');
    await Promise.all([restoreApproval('one'), restoreApproval('one')]);
    expect(restore).toHaveBeenCalledOnce();
    expect(setApproval).toHaveBeenCalledExactlyOnceWith('one', { mode: 'full-access', grant: 'temporary' });
});

it('异步解密或保存尚未结束时撤销，旧授权不会复活', async ({ onTestFinished }) => {
    const root = mkdtempSync(join(tmpdir(), 'zx-approval-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const store = approvalPreferences(root, vault);
    await store.write('one', 'full-access');
    const reading = store.read('one');
    const writing = store.write('two', 'full-access');
    store.forget();
    expect(await reading).toBe('ask');
    await expect(writing).rejects.toThrow();
    expect(await store.read('two')).toBe('ask');
});
