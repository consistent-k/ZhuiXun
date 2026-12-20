import type { DownloadItem, WebContents } from 'electron';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const ticket = new RegExp(`^(?:${uuid}){2}$`);

/** 仅处理当前后端签发的双 UUID 路径，不能把一次性地址交给系统浏览器。 */
export function workspaceDownloadKind(url: string, port: number) {
    const prefix = `http://127.0.0.1:${port}/workspace-download/`;
    if (!url.startsWith(prefix)) return 'external';
    return ticket.test(url.slice(prefix.length)) ? 'download' : 'invalid';
}

export function bindWorkspaceDownloads(contents: WebContents, port: number, report: () => void) {
    const session = contents.session;
    const onDownload = (event: Electron.Event, item: DownloadItem, sender: WebContents) => {
        const [original] = item.getURLChain();
        if (sender !== contents || !original || workspaceDownloadKind(original, port) !== 'download') return;
        // 票据过期或文件改变时后端返回 JSON，Electron 仍触发 will-download，不能把错误正文保存为文件。
        if (item.getURL() !== original || item.getMimeType() !== 'application/octet-stream') {
            event.preventDefault();
            report();
            return;
        }
        item.once('done', (_, state) => {
            if (state === 'interrupted' && !contents.isDestroyed()) report();
        });
    };
    session.on('will-download', onDownload);
    contents.once('destroyed', () => session.off('will-download', onDownload));
    return (url: string) => {
        const kind = workspaceDownloadKind(url, port);
        if (kind === 'external') return false;
        if (kind === 'invalid') report();
        else contents.downloadURL(url);
        return true;
    };
}
