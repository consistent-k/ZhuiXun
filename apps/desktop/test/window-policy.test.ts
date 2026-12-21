import Parser from '@ant-design/x-markdown/es/XMarkdown/core/Parser';
import { expect, it, vi } from 'vitest';

import { sandboxWarning } from '@/pages/home/components/InputBox/sandbox-warning';
import { safeMarkdown } from '@/utils/safe-markdown';

import {
    mainSender,
    internalPage,
    externalPage,
    confirmForeground,
    notificationPayload,
    buildCsp
} from '../electron/window-policy';

it('只信任活动环境的精确主窗口和主框架', () => {
    const mainFrame = { url: 'app://local/index.html' };
    const sender = { mainFrame };
    const win = { webContents: sender, isDestroyed: () => false } as unknown as Electron.BrowserWindow;
    const event = { sender, senderFrame: mainFrame } as unknown as Electron.IpcMainInvokeEvent;
    expect(mainSender(win, event)).toBe(win);
    expect(mainSender(win, { ...event, senderFrame: null })).toBeUndefined();
    expect(mainSender(win, { ...event, sender: {} as Electron.WebContents })).toBeUndefined();
    expect(internalPage('app://local.other/')).toBe(false);
    expect(internalPage('http://localhost:80801', 'http://localhost:8080')).toBe(false);
    expect(internalPage('http://localhost:8080/#/chat', 'http://localhost:8080')).toBe(true);
    expect(internalPage('http://localhost:8080')).toBe(false);
    for (const value of ['file:///doc', 'custom:open', 'data:text/plain,hi', 'https://user@example.org'])
        expect(externalPage(value)).toBe(false);
    for (const value of [null, {}, { title: 'ok', body: 123 }, { title: '' }])
        expect(notificationPayload(value)).toBe(false);
    expect(notificationPayload({ title: '完成' })).toBe(true);
});

it('原生确认要求窗口可见、聚焦且同时只有一个确认', async () => {
    const win = { isVisible: vi.fn(() => true), isFocused: vi.fn(() => false), isDestroyed: () => false };
    const prompt = vi.fn(async () => ({ response: 1 }));
    const request = () => confirmForeground(win as unknown as Electron.BrowserWindow, prompt);
    expect(await request()).toBe(false);
    win.isFocused.mockReturnValue(true);
    win.isVisible.mockReturnValue(false);
    expect(await request()).toBe(false);
    expect(prompt).not.toHaveBeenCalled();
    win.isVisible.mockReturnValue(true);
    expect(await Promise.all([request(), request()])).toEqual([true, false]);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(await request()).toBe(true);
});

it('生产 CSP 仅允许指定后端和应用资源，不加载远程图片和内联脚本', () => {
    const directives = buildCsp(31123).split('; ');
    expect(directives.find((x) => x.startsWith('script-src'))).toBe("script-src 'self' app://local");
    expect(directives.find((x) => x.startsWith('img-src'))).toBe("img-src 'self' data: blob: app://local");
    const connect = directives.find((x) => x.startsWith('connect-src'));
    expect(connect).toContain('http://127.0.0.1:31123');
    expect(connect).not.toMatch(/https:|wss?:/);
});

it('用 XMarkdown 解析概述和图片只保留显式网页链接', () => {
    const parser = new Parser({ markedConfig: safeMarkdown, openLinksInNewTab: true });
    const html = parser.parse(
        '![photo](https://example.org/image?t=123)\n\n<img src="https://example.org" onerror="bad">\n\n[x](custom:open)'
    );
    expect(html).not.toMatch(/<img|onerror|custom:open/);
    expect(html).toContain('href="https://example.org/image?t=123"');
    expect(html).toContain('查看外部图片');
});

it('沙盒能力拉取失败或缺失时不沿用已确认的安全状态', () => {
    expect(sandboxWarning(undefined, undefined, false)).toContain('未知');
    expect(sandboxWarning({ available: true }, new Error('offline'), false)).toContain('无法确认');
    expect(sandboxWarning({ available: true }, undefined, false)).toBeUndefined();
    expect(sandboxWarning({ available: false }, undefined, false)).toContain('不可用');
});
