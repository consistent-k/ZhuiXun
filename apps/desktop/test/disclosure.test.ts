// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import Disclosure from '@/components/Disclosure';

it('收起动画保持零高度直到正文卸载，重新展开仍从零高度开始', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    const cancelledWhileVisible: boolean[] = [];
    const animations: { onfinish: (() => void) | null; frames: Keyframe[] }[] = [];
    Object.defineProperty(HTMLElement.prototype, 'animate', {
        configurable: true,
        value(this: HTMLElement, frames: Keyframe[]) {
            const animation = {
                frames,
                onfinish: null,
                cancel: () => cancelledWhileVisible.push(this.isConnected)
            };
            animations.push(animation);
            return animation;
        }
    });
    const render = (open: boolean) => act(() => root.render(createElement(Disclosure, { open, children: '工具详情' })));
    try {
        render(true);
        act(() => animations[0].onfinish?.());
        cancelledWhileVisible.length = 0;
        render(false);
        expect(animations[1].frames.at(-1)?.height).toBe('0px');
        expect(host.textContent).toBe('工具详情');
        act(() => animations[1].onfinish?.());
        expect(cancelledWhileVisible).not.toContain(true);
        expect(host.textContent).toBe('');
        render(true);
        expect(animations[2].frames[0].height).toBe('0px');
    } finally {
        act(() => root.unmount());
        host.remove();
        if (original) Object.defineProperty(HTMLElement.prototype, 'animate', original);
        else Reflect.deleteProperty(HTMLElement.prototype, 'animate');
        vi.unstubAllGlobals();
    }
});
