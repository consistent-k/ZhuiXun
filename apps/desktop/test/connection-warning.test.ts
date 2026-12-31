// @vitest-environment happy-dom
import { Form, type FormInstance } from 'antd';
import type * as Antd from 'antd';
import { createElement as h, act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';

import { ModelConnection } from '@/components/ModelConnection';
import { Removal } from '@/pages/settings/components/ModelProviderPanel/Removal';
import { ProviderForm } from '@/pages/settings/components/ProviderForm';
import { SearchEditor } from '@/pages/settings/components/WebAccessPanel/SearchEditor';

vi.mock('@/components/Modal', () => ({
    default: ({ children, onOk }: { children: ReactNode; onOk: () => void }) =>
        h('div', {}, children, h('button', { 'data-confirm': 'yes', onClick: onOk }))
}));
// 仅替换下拉菜单交互，保留真实 Form 字段注册、联动、警告与折叠状态。
vi.mock('antd', async (importOriginal) => ({
    ...(await importOriginal<typeof Antd>()),
    Select: ({ onChange, value }: { onChange: (s: string) => void; value: string }) =>
        h(
            'button',
            { type: 'button', 'data-select': value, onClick: () => onChange(value === 'OpenAI' ? 'Bailian' : 'none') },
            value
        )
}));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
async function mount(node: ReactNode) {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
        root.render(node);
    });
    return {
        host,
        dispose: () => {
            act(() => root.unmount());
            host.remove();
        }
    };
}
const local = 'http://localhost:11434/v1';
it.each(['https://example.org', 'http://localhost:8000/v1'])('从 %s 改到本机时提示密钥移除', async (baseURL) => {
    const provider = { name: 'test', kind: 'openai-compatible' as const, baseURL, configured: true, models: [] };
    const ref = { current: null } as React.RefObject<FormInstance | null>;
    const { host, dispose } = await mount(
        h(
            Form,
            { ref, initialValues: provider },
            h(ModelConnection, { provider, names: [], expand: false, setExpanded: () => {} })
        )
    );
    try {
        await act(async () => ref.current!.setFieldValue('baseURL', local));
        await vi.waitFor(() => expect(host.textContent).toContain('保存将移除原密钥'));
    } finally {
        dispose();
    }
});
it('百炼折叠连接设置后仍提示偏离工作空间的地址和协议', async () => {
    const ref = { current: null } as React.RefObject<FormInstance | null>;
    const { host, dispose } = await mount(
        h(Form, { ref }, h(ModelConnection, { names: [], expand: false, setExpanded: () => {} }))
    );
    try {
        await act(async () => host.querySelector<HTMLButtonElement>('[data-select="OpenAI"]')!.click());
        await act(async () =>
            ref.current!.setFieldsValue({
                workspace: 'demo',
                baseURL: 'https://demo.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
            })
        );
        expect(host.textContent).not.toContain('当前请求地址');
        await act(async () => ref.current!.setFieldValue('kind', 'anthropic'));
        expect(host.textContent).toContain('当前请求地址');
        await act(async () =>
            ref.current!.setFieldsValue({ kind: 'openai-compatible', baseURL: 'https://other.example' })
        );
        expect(host.textContent).toContain('当前请求地址为 https://other.example');
    } finally {
        dispose();
    }
});
it('搜索改成无认证时提示移除已存密钥', async () => {
    const { host, dispose } = await mount(
        h(SearchEditor, {
            provider: {
                id: 'x',
                enabled: true,
                kind: 'custom',
                name: 'x',
                configured: true,
                endpoint: 'https://example.com/',
                mapping: {
                    auth: 'bearer',
                    method: 'GET',
                    queryField: 'q',
                    resultsPath: 'items',
                    title: 'title',
                    snippet: 'text',
                    url: 'url'
                }
            },
            names: [],
            busy: false,
            close: () => {},
            save: async () => {}
        })
    );
    try {
        await act(async () => host.querySelector<HTMLButtonElement>('[data-select="bearer"]')!.click());
        await vi.waitFor(() => expect(host.textContent).toContain('保存将移除原密钥'));
    } finally {
        dispose();
    }
});

it.each([false, true])('删除默认项时跳过未配置模型，有可用替代=%s', async (available) => {
    const remove = vi.fn();
    const { host, dispose } = await mount(
        h(Removal, {
            provider: { name: 'a', kind: 'openai', models: ['m'], baseURL: 'https://example.org', configured: true },
            active: 'a/m',
            busy: false,
            close: () => {},
            remove,
            options: [
                { label: 'b', value: 'b/m', disabled: true },
                { label: 'c', value: 'c/m', disabled: !available }
            ]
        })
    );
    try {
        host.querySelector<HTMLButtonElement>('[data-confirm]')!.click();
        expect(remove).toHaveBeenCalledWith(available ? 'c/m' : undefined);
    } finally {
        dispose();
    }
});
it.each(['http://remote.example', 'http://localhost:8000', 'https://remote.example'])(
    '远程明文传输提醒 %s',
    async (baseURL) => {
        const provider = { name: 'test', kind: 'openai-compatible' as const, baseURL, configured: true, models: [] };
        const { host, dispose } = await mount(
            h(
                Form,
                { initialValues: provider },
                h(ModelConnection, { names: [], provider, expand: false, setExpanded: () => {} })
            )
        );
        try {
            expect(host.textContent?.includes('明文发送密钥')).toBe(baseURL === 'http://remote.example');
        } finally {
            dispose();
        }
    }
);

it('编辑连接仅展示自定义头，留空保留，删除最后一行提交空映射', async () => {
    const save = vi.fn();
    const provider = {
        name: 'demo',
        kind: 'openai-compatible' as const,
        baseURL: 'https://openrouter.ai/api/v1',
        configured: true,
        models: [],
        headerNames: ['x-project']
    };
    const { host, dispose } = await mount(h(ProviderForm, { names: [], provider, save, close: vi.fn(), busy: false }));
    try {
        expect(host.querySelectorAll('[aria-label="请求头名称"]')).toHaveLength(1);
        expect(host.querySelector<HTMLInputElement>('[aria-label="请求头名称"]')!.value).toBe('x-project');
        const submit = async () => act(async () => host.querySelector<HTMLButtonElement>('[data-confirm]')!.click());
        await submit();
        await vi.waitFor(() =>
            expect(save).toHaveBeenCalledWith(expect.objectContaining({ headers: { 'x-project': '' } }))
        );
        await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="删除请求头"]')!.click());
        await submit();
        await vi.waitFor(() => expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ headers: {} })));
    } finally {
        dispose();
    }
});
