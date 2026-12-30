import { expect, it, vi } from 'vitest';

import { useModelStore, modelOptions } from '@/stores/modelStore';
import { resolveContextWindow } from '@/utils/resolveContextWindow';

it('模型选择隔离会话，保留多段 ID，重命名同步，删除或跟随默认时清除覆盖', () => {
    const { choose, sync } = useModelStore.getState();
    const provider = {
        name: 'one',
        baseURL: 'https://example.test',
        kind: 'openai' as const,
        configured: true,
        models: ['a', 'org/b'],
        modelMeta: { 'org/b': { contextWindow: 32000 } }
    };
    const config = { providers: [provider], activeModel: 'one/a' };
    sync(config);
    choose('first', modelOptions(config)[1].value);
    expect(useModelStore.getState().byId).toEqual({ first: 'one/org/b' });
    expect(resolveContextWindow(config, useModelStore.getState().byId.first)).toBe(32000);
    choose('second', 'one/a');
    choose('second');
    sync({ providers: [{ ...provider, name: 'two' }], activeModel: 'two/a' }, { from: 'one', to: 'two' });
    expect(useModelStore.getState().byId).toEqual({ first: 'two/org/b' });
    sync({ providers: [{ ...provider, name: 'two', models: ['a'] }], activeModel: 'two/a' });
    expect(useModelStore.getState().byId).toEqual({});
});

it('无密钥的远程选项禁用，本机兼容服务可用', () => {
    const p = {
        kind: 'openai-compatible' as const,
        configured: false,
        models: ['a'],
        name: 'r',
        baseURL: 'https://example.org'
    };
    expect(
        modelOptions({ providers: [p, { ...p, name: 'l', baseURL: 'http://localhost:8080' }], activeModel: '' }).map(
            (o) => o.disabled
        )
    ).toEqual([true, false]);
});

it('按提供方与完整模型名分别记忆强度，默认或不支持时不发参数', async () => {
    const { reasoningSelection } = await import('@/stores/reasoningStore');
    const config = {
        providers: ['a', 'b'].map((name) => ({
            name,
            kind: 'openai-compatible' as const,
            baseURL: 'http://localhost',
            models: ['org/model', 'unknown'],
            configured: true,
            modelMeta: { 'org/model': { reasoning: { default: name === 'a' ? ('high' as const) : ('low' as const) } } },
            reasoningEfforts: { 'org/model': ['low' as const, 'high' as const] }
        })),
        activeModel: 'a/org/model'
    };
    expect(reasoningSelection(config).effort).toBe('high');
    expect(reasoningSelection(config, 'b/org/model').effort).toBe('low');
    expect(reasoningSelection(config, 'a/unknown').effort).toBeUndefined();
    config.providers[0].reasoningEfforts['org/model'] = ['low'];
    expect(reasoningSelection(config).effort).toBeUndefined();
});

it('模型显示名称仅精简已知命名空间，品牌按实际模型选择', async () => {
    const { modelLabel, modelBrand } = await import('@/components/ModelConnection/modelBrand');
    expect(modelLabel('z-ai/glm-test-flash')).toBe('GLM-test-Flash');
    expect(modelBrand('z-ai/glm-test-flash')).toBe('zhipu');
    expect(modelLabel('moonshotai/kimi-k3.1-pro')).toBe('Kimi-K3.1-Pro');
    expect(modelBrand('openrouter/free')).toBe('openrouter');
    expect(modelLabel('team/gpt-test')).toBe('team/gpt-test');
    expect(modelLabel('a/b/model')).toBe('a/b/model');
    expect(modelBrand('custom-v1')).toBe('');
});

it('切换会话连续保存档位时按顺序写入，失败不阻塞后续选择', async () => {
    const services = await import('@/services');
    const { saveReasoning, waitForReasoning } = await import('@/stores/reasoningStore');
    let rejectFirst!: (error: Error) => void;
    const first = new Promise<never>((_, reject) => {
        rejectFirst = reject;
    });
    const edit = vi
        .spyOn(services, 'editModelApi')
        .mockReturnValueOnce(first)
        .mockResolvedValueOnce({ code: 0, data: { providers: [], activeModel: '' } });
    try {
        const failed = saveReasoning('a/org/model', 'low');
        const latest = saveReasoning('a/org/model', 'high');
        await Promise.resolve();
        expect(edit).toHaveBeenCalledTimes(1);
        expect(waitForReasoning('a/org/model')).toBe(latest);
        rejectFirst(new Error('保存失败'));
        await expect(failed).rejects.toThrow('保存失败');
        await latest;
        expect(edit).toHaveBeenLastCalledWith('a', 'org/model', { effort: 'high' });
        expect(waitForReasoning('a/org/model')).toBeUndefined();
    } finally {
        edit.mockRestore();
    }
});

it('模型编辑器与输入框按提交顺序写入，发送等待最后一次编辑', async () => {
    const services = await import('@/services');
    const { saveModelChange, saveReasoning, waitForReasoning } = await import('@/stores/reasoningStore');
    const response = { code: 0, data: { providers: [], activeModel: '' } };
    let finish!: () => void;
    const edit = vi
        .spyOn(services, 'editModelApi')
        .mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = () => resolve(response);
                })
        )
        .mockResolvedValueOnce(response);
    try {
        const first = saveReasoning('demo/org/m', 'high');
        await Promise.resolve();
        const meta = { contextWindow: 8192 };
        const last = saveModelChange('demo', 'org/m', { meta });
        const count = edit.mock.calls.length;
        const pending = waitForReasoning('demo/org/m');
        finish();
        await Promise.all([first, last]);
        expect(count).toBe(1);
        expect(pending).toBe(last);
        expect(edit).toHaveBeenLastCalledWith('demo', 'org/m', { meta });
    } finally {
        edit.mockRestore();
    }
});
