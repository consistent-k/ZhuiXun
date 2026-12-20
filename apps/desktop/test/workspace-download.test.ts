import { EventEmitter } from 'node:events';

import type { WebContents } from 'electron';
import { expect, it, vi } from 'vitest';

import { bindWorkspaceDownloads, workspaceDownloadKind } from '../electron/workspace-download';

const url = 'http://127.0.0.1:31002/workspace-download/' + '12345678-1111-4111-8111-111111111111'.repeat(2);
it('下载范围限于实际后端及完整一次性路径', () => {
    expect(workspaceDownloadKind(url, 31002)).toBe('download');
    expect(workspaceDownloadKind(url, 31001)).toBe('external');
    expect(workspaceDownloadKind(url.replace('127.0.0.1', 'example.org'), 31002)).toBe('external');
    expect(workspaceDownloadKind(url + '?test', 31002)).toBe('invalid');
    expect(workspaceDownloadKind(url.slice(0, -1), 31002)).toBe('invalid');
});
it('拒绝保存错误正文，区分中断与用户取消，窗口销毁解除监听', () => {
    const session = new EventEmitter();
    const contents = Object.assign(new EventEmitter(), { session, downloadURL: vi.fn(), isDestroyed: () => false });
    const report = vi.fn();
    const handle = bindWorkspaceDownloads(contents as unknown as WebContents, 31002, report);
    expect(handle(url)).toBe(true);
    expect(contents.downloadURL).toHaveBeenCalledWith(url);
    const preventDefault = vi.fn();
    for (const state of ['error', 'cancelled', 'completed', 'interrupted']) {
        const item = Object.assign(new EventEmitter(), {
            getURLChain: () => [url],
            getURL: () => url,
            getMimeType: () => (state === 'error' ? 'application/json' : 'application/octet-stream')
        });
        session.emit('will-download', { preventDefault }, item, contents);
        item.emit('done', {}, state);
    }
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledTimes(2);
    contents.emit('destroyed');
    expect(session.listenerCount('will-download')).toBe(0);
});
