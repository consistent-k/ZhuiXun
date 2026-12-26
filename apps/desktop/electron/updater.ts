import { app, ipcMain, net, shell, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import electronUpdater, { type ProgressInfo, type UpdateInfo } from 'electron-updater';

import type { UpdaterEventPayload as UpdaterEvent } from '../src/types/zhuixun';

import { downloadDmg, macAsset, verifyDmg } from './mac-download.ts';
import {
    currentChannel,
    downloadPageFor,
    getSelectedChannelId,
    listChannelViews,
    setSelectedChannelId,
    type UpdateChannelView
} from './update-channels.ts';
import { mainSender, externalPage } from './window-policy.ts';

// electron-updater 是 CJS，ESM 主进程下用默认导入再解构（固定写法）。
const { autoUpdater } = electronUpdater;

/**
 * 应用更新内核（主进程）。
 *
 * - 全局 autoDownload=false：命中新版本后由渲染侧用户确认再下载/跳转，UX 可控。
 * - 多渠道：feed 不写死，由内置渠道注册表（update-channels.ts）按用户所选 id 提供；每次检查前
 *   setFeedURL 切到当前渠道。渠道地址全部内置、不经 settings.json、不下发渲染进程。
 * - 平台分叉（两端均无代码签名）：
 *     - Windows：应用内下载 + quitAndInstall 全自动。
 *     - macOS：Squirrel.Mac 强校验签名，无签名无法安装 → 独立下载 DMG 并校验，用户手动安装。
 * - dev（!app.isPackaged）：不检查更新，但仍注册全部 IPC（含渠道列表/切换），渲染侧 invoke 不报错。
 */

const isMac = process.platform === 'darwin';

type CheckResult = { status: 'checking' | 'not-available' | 'error'; note?: string };

let getWindow: (() => BrowserWindow | undefined) | undefined;
let asset: ReturnType<typeof macAsset>;
let installer: string | undefined;
let controller: AbortController | undefined;
let wired = false;
let latest: UpdaterEvent | undefined;
// 展示事件不能代替异步操作锁。
let operation: 'idle' | 'checking' | 'downloading' = 'idle';

function busy(): boolean {
    return operation !== 'idle' || latest?.type === 'progress';
}

async function checkFeed(): Promise<CheckResult> {
    asset = undefined;
    installer = undefined;
    operation = 'checking';
    send({ type: 'checking' });
    try {
        applyCurrentFeed();
        const result = await autoUpdater.checkForUpdates();
        if (!result && latest?.type === 'checking') send({ type: 'not-available' });
        return { status: 'checking' };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        send({ type: 'error', message });
        return { status: 'error', note: message };
    } finally {
        operation = 'idle';
    }
}

function send(event: UpdaterEvent): void {
    latest = event;
    const win = getWindow?.();
    if (win && !win.isDestroyed()) win.webContents.send('updater:event', event);
}

function notesToString(notes: UpdateInfo['releaseNotes']): string | undefined {
    if (!notes) return undefined;
    if (typeof notes === 'string') return notes;
    return notes.map((n) => (typeof n === 'string' ? n : (n.note ?? ''))).join('\n');
}

/** 把 feed 切到当前所选渠道（每次检查前调用，使切换渠道即时生效）。 */
function applyCurrentFeed(): void {
    autoUpdater.setFeedURL(currentChannel().feed);
}

function wireAutoUpdaterEvents(): void {
    if (wired) return;
    wired = true;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;

    autoUpdater.on('update-available', (info: UpdateInfo) => {
        if (operation !== 'checking') return;
        asset = isMac ? macAsset(info, currentChannel().feed) : undefined;
        send({
            type: 'available',
            version: info.version,
            releaseNotes: notesToString(info.releaseNotes),
            // 下载页按当前渠道取（github→tag 页；generic/obs→渠道下载页）
            releaseUrl: downloadPageFor(currentChannel(), info.version),
            canDownload: !isMac || !!asset,
            canAutoInstall: !isMac
        });
    });
    autoUpdater.on('update-not-available', () => operation === 'checking' && send({ type: 'not-available' }));
    autoUpdater.on('download-progress', (p: ProgressInfo) =>
        send({
            type: 'progress',
            percent: Math.round(p.percent),
            transferred: p.transferred,
            total: p.total,
            speed: p.bytesPerSecond,
            cancellable: false
        })
    );
    autoUpdater.on(
        'update-downloaded',
        (info: UpdateInfo) => !isMac && send({ type: 'downloaded', version: info.version, canAutoInstall: true })
    );
    autoUpdater.on('error', (err: Error) => send({ type: 'error', message: err.message }));
}

type RequestInstall = (install: () => void) => void;

function registerIpcHandlers(requestInstall: RequestInstall): void {
    const trusted = (event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>) =>
        mainSender(
            getWindow?.(),
            event,
            app.isPackaged ? undefined : (process.env.VITE_DEV_SERVER_URL ?? 'http://localhost:8080')
        );
    function handle<T extends unknown[]>(name: string, listener: (event: IpcMainInvokeEvent, ...args: T) => unknown) {
        ipcMain.handle(name, (event, ...args: T) => {
            if (!trusted(event)) throw Error('拒绝非主窗口请求');
            return listener(event, ...args);
        });
    }
    // 启动检查可能早于 React 挂载，重载后也需恢复最近一次状态。回放和实时事件走同一通道。
    ipcMain.on('updater:subscribe', (event) => {
        if (latest && trusted(event)) event.sender.send('updater:event', latest);
    });

    // 渠道清单（脱敏，仅 id + 显示名，不含地址）；dev 也可用，供设置页渲染单选。
    handle('updater:listChannels', (): UpdateChannelView[] => listChannelViews());

    // 当前所选渠道 id。
    handle('updater:getChannel', (): string => getSelectedChannelId());

    // 切换渠道：白名单校验 + 持久化，成功后按新渠道立即检查一次（打包态）。
    handle('updater:setChannel', async (_e: IpcMainInvokeEvent, id: string): Promise<{ id: string }> => {
        // electron-updater 会复用在途检查，切源会让旧渠道结果被误认成新渠道。
        if (busy()) return { id: getSelectedChannelId() };
        try {
            setSelectedChannelId(id);
        } catch (error) {
            send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
            return { id: getSelectedChannelId() };
        }
        if (app.isPackaged) await checkFeed();
        return { id: getSelectedChannelId() };
    });

    handle('updater:check', async (): Promise<CheckResult> => {
        if (!app.isPackaged) return { status: 'not-available', note: 'dev 环境不检查更新' };
        if (busy()) return { status: 'checking' };
        return checkFeed();
    });

    handle('updater:cancelDownload', () => controller?.abort());
    handle('updater:openInstaller', async () => {
        if (!app.isPackaged || !isMac || busy() || latest?.type !== 'downloaded' || !asset || !installer) return;
        const path = installer;
        try {
            // 下载目录中的文件可能在确认安装前被替换，打开前重新核验。
            await verifyDmg(path, asset);
            if (installer !== path) return;
            const error = await shell.openPath(path);
            if (error) throw Error(error);
        } catch (error) {
            if (installer === path) send({ type: 'error', message: String(error) });
        }
    });
    handle('updater:download', async () => {
        if (!app.isPackaged || busy() || latest?.type !== 'available' || !latest.canDownload) return;
        const available = latest;
        const dmg = asset;
        operation = 'downloading';
        send({ type: 'progress', percent: 0, transferred: 0, total: dmg?.size ?? 0, speed: 0, cancellable: !!dmg });
        try {
            if (!isMac) {
                await autoUpdater.downloadUpdate();
                return;
            }
            if (!dmg) throw Error('找不到匹配的安装包');
            controller = new AbortController();
            installer = await downloadDmg(
                dmg,
                app.getPath('downloads'),
                controller.signal,
                (transferred, speed) =>
                    send({
                        type: 'progress',
                        transferred,
                        speed,
                        total: dmg.size,
                        percent: Math.floor((transferred * 100) / dmg.size),
                        cancellable: true
                    }),
                (url, init) => net.fetch(url, init)
            );
            send({ type: 'downloaded', version: available.version, canAutoInstall: false });
        } catch (error) {
            if (controller?.signal.aborted) send({ ...available, cancelled: true });
            else send({ type: 'error', message: error instanceof Error ? error.message : String(error) });
        } finally {
            controller = undefined;
            operation = 'idle';
        }
    });

    handle('updater:quitAndInstall', (): void => {
        if (!app.isPackaged || isMac || latest?.type !== 'downloaded') return;
        // isSilent=false（显示安装器）, isForceRunAfter=true（装完自动重开）
        // electron-updater 会先拉起安装器再调用 app.quit，必须先经过应用的退出确认。
        requestInstall(() => autoUpdater.quitAndInstall(false, true));
    });

    handle('updater:openReleasePage', async (_e: IpcMainInvokeEvent, url?: string): Promise<void> => {
        // 只使用内置渠道生成的链接，渲染层不能指定任意目的地。
        const page = latest?.type === 'available' ? latest.releaseUrl : downloadPageFor(currentChannel());
        if ((!url || url === page) && externalPage(page) && page.startsWith('https://')) await shell.openExternal(page);
    });
}

/** 主进程启动时调用：注册 IPC、绑定事件、打包态下按当前渠道启动自动检查一次。 */
export function initUpdater(windowGetter: () => BrowserWindow | undefined, requestInstall: RequestInstall): void {
    getWindow = windowGetter;
    registerIpcHandlers(requestInstall);

    if (!app.isPackaged) return; // dev：不检查更新（IPC 已注册，渲染侧 invoke 正常返回）

    wireAutoUpdaterEvents();
    void checkFeed();
}
