// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import PreviewHeader from '@/pages/home/components/WorkspacePanel/PreviewHeader';
import { useWorkspacePanelStore as store } from '@/stores/workspacePanelStore';

vi.mock('@/utils/antdStatic', () => ({ staticApi: {} }));
vi.mock('@/services/workspace', () => ({}));

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const onClose = vi.fn();
const onExpand = vi.fn();
const selected = () => host.querySelector('[role="tab"][aria-selected="true"]') as HTMLButtonElement;
function render(expanded = false) {
    act(() =>
        root.render(createElement(PreviewHeader, { id: 'preview', expanded, onExpand, onClose, closeRef: null }))
    );
}
beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    document.body.append(host);
    root = createRoot(host);
    store.setState({ instance: 'test', panels: {} });
    for (const name of ['a.ts', 'b.csv', 'c.md']) {
        store.getState().openFile('preview', { kind: 'workspace', name, path: name, turnId: 'turn' });
    }
    render();
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
});
it('全屏保留文件标签，切换文件不触发面板收起', () => {
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="全屏"]')!.click());
    expect(onExpand).toHaveBeenCalledOnce();
    render(true);
    expect(host.querySelector('[aria-label="退出全屏"]')).not.toBeNull();
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="a.ts"]')!.click());
    expect(selected().textContent).toBe('a.ts');
    expect(onClose).not.toHaveBeenCalled();
});
it('键盘切换、删除标签时焦点跟随当前文件', () => {
    const press = (key: string) =>
        act(() => {
            selected().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        });
    press('Home');
    expect(selected().textContent).toBe('a.ts');
    press('ArrowLeft');
    expect(selected().textContent).toBe('c.md');
    press('Delete');
    expect(selected().textContent).toBe('b.csv');
    expect(document.activeElement).toBe(selected());
    expect(host.querySelectorAll('[role="tab"]')).toHaveLength(2);
});
