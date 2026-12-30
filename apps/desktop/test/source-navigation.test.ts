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
