import { expect, it } from 'vitest';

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
