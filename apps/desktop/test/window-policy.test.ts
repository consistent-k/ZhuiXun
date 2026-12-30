import { readFileSync } from 'node:fs';

import Parser from '@ant-design/x-markdown/es/XMarkdown/core/Parser';
import { expect, it, vi } from 'vitest';

import { sandboxWarning } from '@/pages/home/components/InputBox/sandbox-warning';
import { safeMarkdown, webMarkdown } from '@/utils/safe-markdown';

import { previewHeaders, autoplayPolicy } from '../electron/preview-policy';
import {
    previewNavigation,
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

it('预览只放行固定容器与内部空白文档，拒绝外部和应用内其他导航', () => {
    expect(buildCsp(31001).split('; ')).toContain('frame-src app://preview/preview-host.html');
    expect(previewNavigation('app://preview/preview-host.html')).toBe(true);
    expect(previewNavigation('about:srcdoc')).toBe(true);
    expect(previewNavigation('http://localhost:8080/preview-host.html', 'http://localhost:8080')).toBe(true);
    for (const url of [
        'app://local/index.html',
        'app://preview/preview-host.html?other',
        'http://localhost:8080/preview-host.html',
        'https://example.org',
        'file:///file',
        'data:text/html,text'
    ]) {
        expect(previewNavigation(url)).toBe(false);
    }
});

it('HTML 预览容器限制资源来源并隔离内层文档', () => {
    expect(previewHeaders['Connection-Allowlist']).toBe('()');
    expect(autoplayPolicy).toBe('document-user-activation-required');
    const host = readFileSync(new URL('../public/preview-host.html', import.meta.url), 'utf8');
    const policy = host.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1].split('; ');
    expect(policy).toEqual(
        expect.arrayContaining([
            "default-src 'none'",
            "frame-src 'none'",
            "connect-src 'none'",
            "form-action 'none'",
            "base-uri 'none'",
            "script-src 'unsafe-inline'",
            "style-src 'unsafe-inline'",
            'img-src data: blob:'
        ])
    );
    expect(host).toContain("frame.sandbox = 'allow-scripts'");
    expect(host).toContain('event.source !== parent');
    expect(host).not.toContain('allow-same-origin');
});

it('网页正文以最终页面为基准解析站内链接，图片不自动加载', () => {
    const parser = new Parser({ markedConfig: webMarkdown('https://example.org/zh/page'), openLinksInNewTab: true });
    const html = parser.parse(
        '[群](/alert/qq) [邮件](alerts#email) [记录](?kind=global&n=1#log) [锚点](#top) [站外](https://other.example/a) ![图](./cover.png)'
    );
    for (const url of [
        'https://example.org/alert/qq',
        'https://example.org/zh/alerts#email',
        'https://example.org/zh/page?kind=global&amp;n=1#log',
        'https://example.org/zh/page#top',
        'https://other.example/a',
        'https://example.org/zh/cover.png'
    ])
        expect(html).toContain('href="' + url + '"');
    expect(html).toContain('target="_blank"');
    expect(html).not.toMatch(/<img|__zhuixun_file_reference__/);
});
it('无来源网页不猜路径，禁止文件、脚本及带凭据的链接', () => {
    for (const base of ['', 'https://example.org/zh']) {
        const parser = new Parser({ markedConfig: webMarkdown(base), openLinksInNewTab: true });
        const html = parser.parse(
            '[文件](file:///report.txt) [脚本](javascript:alert) [凭据](https://u:p@example.org/) [站内](/alert/qq)'
        );
        expect(html).not.toMatch(/file:|javascript:|u:p/);
        if (!base) expect(html).not.toContain('href=');
    }
});

function parsePage(base: string, markdown: string) {
    return new Parser({ markedConfig: webMarkdown(base), openLinksInNewTab: true }).parse(markdown);
}
it('非法来源保留绝对链接和图片，合法来源不继承凭据', () => {
    const html = parsePage('example.com/page', '[A](https://example.org/a) ![B](https://example.org/b) [C](/c)');
    expect(html).toContain('href="https://example.org/a"');
    expect(html).toContain('href="https://example.org/b"');
    expect(html).not.toContain('/c"');
    const relative = parsePage('https://u:p@example.org/page', '[C](/c)');
    expect(relative).toContain('href="https://example.org/c"');
    expect(relative).not.toContain('u:p');
});
it('网页链接保留并转义悬停说明', () => {
    expect(parsePage('https://example.org', `[C](/c 'A & "B"')`)).toContain('title="A &amp; &quot;B&quot;"');
});
