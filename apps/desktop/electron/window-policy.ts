import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';

export function internalPage(raw: string, devURL?: string) {
    try {
        const url = new URL(raw);
        if (url.username || url.password) return false;
        return devURL
            ? url.origin === new URL(devURL).origin && /^https?:$/.test(url.protocol)
            : url.protocol === 'app:' && url.host === 'local';
    } catch {
        return false;
    }
}

export function externalPage(raw: string) {
    try {
        const url = new URL(raw);
        return !url.username && !url.password && /^https?:$/.test(url.protocol);
    } catch {
        return false;
    }
}

export function mainSender(
    win: BrowserWindow | undefined,
    event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>,
    devURL?: string
) {
    if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        !event.senderFrame ||
        event.senderFrame !== win.webContents.mainFrame ||
        !internalPage(event.senderFrame.url, devURL)
    )
        return;
    return win;
}

export function notificationPayload(value: unknown): value is { title: string; body?: string } {
    if (!value || typeof value !== 'object') return false;
    const { title, body } = value as Record<string, unknown>;
    return (
        typeof title === 'string' &&
        !!title.trim() &&
        title.length <= 256 &&
        (body === undefined || (typeof body === 'string' && body.length <= 4096))
    );
}

// 原生对话框暂时接管焦点，返回后调用方复查窗口和会话。
let confirming = false;
export async function confirmForeground(win: BrowserWindow, prompt: () => Promise<{ response: number }>) {
    if (confirming || !win.isVisible() || !win.isFocused()) return false;
    confirming = true;
    try {
        return (await prompt()).response === 1 && !win.isDestroyed() && win.isVisible();
    } finally {
        confirming = false;
    }
}

export const PREVIEW_HOST = 'app://preview/preview-host.html';

export function previewNavigation(url: string, devURL?: string) {
    return (
        url === 'about:srcdoc' ||
        url === 'about:blank' ||
        url === (devURL ? new URL('/preview-host.html', devURL).href : PREVIEW_HOST)
    );
}

/** 生产环境 CSP：self + app://local，connect-src 放行后端 127.0.0.1:<实际端口>。 */
export function buildCsp(backendPort: number): string {
    return [
        "object-src 'none'",
        "base-uri 'none'",
        `frame-src ${PREVIEW_HOST}`,
        "default-src 'self' app://local",
        "script-src 'self' app://local",
        "style-src 'self' 'unsafe-inline' app://local",
        "worker-src 'self' blob: app://local",
        "img-src 'self' data: blob: app://local",
        "font-src 'self' data: app://local",
        `connect-src 'self' app://local blob: http://127.0.0.1:${backendPort}`
    ].join('; ');
}
