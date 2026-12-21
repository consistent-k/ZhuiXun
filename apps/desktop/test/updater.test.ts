import { EventEmitter } from 'node:events';

import { expect, it, vi } from 'vitest';

const ipc = new EventEmitter();
const handlers = new Map<string, (...args: unknown[]) => unknown>();
const updater = Object.assign(new EventEmitter(), {
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    quitAndInstall: vi.fn()
});
const change = vi.fn();
vi.mock('electron', () => ({
    app: { isPackaged: true },
    ipcMain: Object.assign(ipc, { handle: handlers.set.bind(handlers) }),
    shell: { openExternal: vi.fn() }
}));
vi.mock('electron-updater', () => ({ default: { autoUpdater: updater } }));
vi.mock('../electron/update-channels', () => ({
    currentChannel: () => ({ feed: 'fixture' }),
    getSelectedChannelId: () => 'first',
    setSelectedChannelId: change,
    listChannelViews: () => [],
    downloadPageFor: () => 'https://example.org/release'
}));

it('replays startup results, serializes channel changes and rejects stale install actions', async () => {
    const platform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    try {
        const { initUpdater } = await import('../electron/updater');
        let finish!: (ok: boolean) => void;
        const check = new Promise<boolean>((resolve) => {
            finish = resolve;
        });
        updater.checkForUpdates.mockReturnValueOnce(check);
        const sender = { send: vi.fn(), mainFrame: { url: 'app://local/index.html' } };
        const event = { sender, senderFrame: sender.mainFrame };
        const install = vi.fn();
        initUpdater(
            () => ({ webContents: sender, isDestroyed: () => false }) as unknown as Electron.BrowserWindow,
            install
        );
        const invoke = (name: string, ...args: unknown[]) => handlers.get('updater:' + name)!(event, ...args);
        for (const handler of handlers.values())
            expect(() => handler({ sender, senderFrame: { ...sender.mainFrame } })).toThrow('非主窗口');
        await invoke('setChannel', 'second');
        await invoke('check');
        expect(change).not.toHaveBeenCalled();
        expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
        updater.emit('update-available', { version: '2' });
        await invoke('download');
        expect(updater.downloadUpdate).not.toHaveBeenCalled();
        finish(true);
        await check;
        sender.send.mockClear();
        ipc.emit('updater:subscribe', event);
        expect(sender.send).toHaveBeenCalledWith(
            'updater:event',
            expect.objectContaining({ type: 'available', version: '2' })
        );
        const { shell } = await import('electron');
        await invoke('openReleasePage', 'https://other.invalid/');
        expect(shell.openExternal).not.toHaveBeenCalled();
        await invoke('openReleasePage');
        expect(shell.openExternal).toHaveBeenCalledWith('https://example.org/release');
        await invoke('download');
        updater.emit('update-not-available');
        await invoke('download');
        await invoke('setChannel', 'second');
        expect(change).not.toHaveBeenCalled();
        expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
        invoke('quitAndInstall');
        expect(install).not.toHaveBeenCalled();
        updater.emit('update-downloaded', { version: '2' });
        invoke('quitAndInstall');
        expect(install).toHaveBeenCalledOnce();
        expect(updater.quitAndInstall).not.toHaveBeenCalled();
        await invoke('check');
        invoke('quitAndInstall');
        expect(install).toHaveBeenCalledOnce();
    } finally {
        Object.defineProperty(process, 'platform', { value: platform, configurable: true });
    }
});
