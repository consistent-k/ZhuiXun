// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { ModelPicker } from '@/pages/home/components/InputBox/ModelPicker';
import { useModelStore } from '@/stores/modelStore';

vi.mock('@/stores', () => ({
    useChatStore: (select: (s: object) => unknown) => select({ currentConversationId: 'test', conversations: [] })
}));
vi.mock('@/services/settings', () => ({
    fetchModelConfigApi: async () => ({ code: 0, data: useModelStore.getState().config })
}));
vi.mock('@/pages/home/components/InputBox/pickerStyles', () => ({ usePickerStyles: () => ({ styles: 'test' }) }));

it('键盘打开即搜索，唯一结果回车选中，Esc 和选择后焦点回到按钮', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    useModelStore.getState().sync({
        providers: [
            {
                name: 'demo',
                kind: 'openai',
                models: ['alpha', 'beta'],
                configured: true,
                baseURL: 'https://example.org'
            }
        ],
        activeModel: 'demo/alpha'
    });
    const host = document.createElement('div'),
        root = createRoot(host);
    document.body.append(host);
    try {
        await act(async () => root.render(createElement(MemoryRouter, null, createElement(ModelPicker))));
        const trigger = host.querySelector('button')!;
        const open = async () => {
            trigger.focus();
            await act(async () => trigger.click());
            const input = document.querySelector<HTMLInputElement>('input[aria-label="搜索模型"]')!;
            expect(document.activeElement === input).toBe(true);
            return input;
        };
        const key = (input: HTMLInputElement, key: string) =>
            act(() => {
                input.dispatchEvent(
                    new KeyboardEvent('keydown', { key, bubbles: true, keyCode: key === 'Enter' ? 13 : 27 })
                );
            });
        key(await open(), 'Escape');
        expect(document.activeElement === trigger).toBe(true);
        const input = await open();
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'beta');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        key(input, 'Enter');
        expect(useModelStore.getState().byId.test).toBe('demo/beta');
        expect(document.activeElement === trigger).toBe(true);
    } finally {
        act(() => root.unmount());
        host.remove();
        vi.unstubAllGlobals();
    }
});
