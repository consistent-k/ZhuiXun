// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import SourcePreview from '@/pages/home/components/WorkspacePanel/SourcePreview';

it('同一文件重复点击行号链接时清除旧搜索，不重新启动高亮', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const postMessage = vi.fn();
    vi.stubGlobal(
        'Worker',
        class {
            postMessage = postMessage;
            terminate() {}
        }
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const render = () =>
        act(() =>
            root.render(
                createElement(SourcePreview, {
                    reference: {},
                    line: 2,
                    text: 'first\nsecond\nthird',
                    filename: '.ts',
                    searching: true,
                    markdown: false
                })
            )
        );
    const active = () => host.querySelector('.workspace-code-selected')?.getAttribute('data-line');
    try {
        render();
        expect(active()).toBe('2');
        const input = host.querySelector('input')!;
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'third');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(active()).toBe('3');
        render();
        expect(active()).toBe('2');
        expect(input.value).toBe('');
        expect(postMessage).toHaveBeenCalledOnce();
    } finally {
        act(() => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
    }
});

it('SVG 解码失败后更新正文能重新加载', async () => {
    const { SvgPreview } = await import('@/pages/home/components/WorkspacePanel/WebPreview');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div'),
        root = createRoot(host);
    const render = (text: string) => act(() => root.render(createElement(SvgPreview, { text, name: 'x.svg' })));
    try {
        render('broken');
        act(() => {
            host.querySelector('img')!.dispatchEvent(new Event('error'));
        });
        expect(host.querySelector('[role=status]')).toBeTruthy();
        render('<svg xmlns="http://www.w3.org/2000/svg"/>');
        expect(host.querySelector('img')?.src).toMatch(/^blob:/);
        expect(host.querySelector('[role=status]')).toBeNull();
    } finally {
        act(() => root.unmount());
        vi.unstubAllGlobals();
    }
});
it('新正文不沿用旧颜色，高亮超时或启动失败仍可读', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const host = document.createElement('div'),
        root = createRoot(host);
    const workers: FakeWorker[] = [];
    class FakeWorker {
        constructor() {
            workers.push(this);
        }
        onmessage?: (e: unknown) => void;
        terminate = vi.fn();
        postMessage() {}
    }
    vi.stubGlobal('Worker', FakeWorker);
    const render = (text: string) =>
        act(() =>
            root.render(
                createElement(SourcePreview, {
                    reference: {},
                    text,
                    filename: 'x.ts',
                    searching: false,
                    markdown: false
                })
            )
        );
    try {
        render('abc');
        act(() => workers[0].onmessage?.({ data: [{ kind: 'keyword', start: 0, end: 3 }] }));
        expect(host.querySelector('.syntax-keyword')).toBeTruthy();
        render('def');
        expect(host.querySelector('.syntax-keyword')).toBeNull();
        vi.advanceTimersByTime(2100);
        expect(workers[1].terminate).toHaveBeenCalled();
        vi.stubGlobal(
            'Worker',
            class {
                constructor() {
                    throw Error('blocked');
                }
            }
        );
        render('ghi');
        expect(host.textContent).toContain('ghi');
    } finally {
        act(() => root.unmount());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
