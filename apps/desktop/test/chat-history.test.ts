import { beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
    fetchConversationsApi: vi.fn(),
    moveConversationApi: vi.fn(),
    setConversationPersonaApi: vi.fn(),
    setConversationModelApi: vi.fn(),
    renameConversationApi: vi.fn(),
    fetchConversationApi: vi.fn(),
    saveConversationApi: vi.fn(),
    deleteConversationApi: vi.fn(),
    clearConversationsApi: vi.fn()
}));
vi.mock('@/services', () => api);
vi.mock('@/stores/workspacePanelStore', () => ({
    useWorkspacePanelStore: { getState: () => ({ forget: vi.fn(), forgetAll: vi.fn(), release: vi.fn() }) }
}));
beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
});
const history = { code: 0, data: { id: 'a', messages: [{ id: 'm1', role: 'user', content: 'test', parts: [] }] } };

it.each([{ code: 404 }, { code: 0, data: { id: 'a' } }, { code: 0, data: { id: 'b', messages: [] } }])(
    '失败或不匹配的响应不占用空缓存 %j',
    async (response) => {
        const { useChatStore: store } = await import('@/stores/chatStore');
        api.fetchConversationApi.mockResolvedValueOnce(response).mockResolvedValueOnce(history);
        expect(await store.getState().loadMessages('a')).toBeNull();
        expect(store.getState().messagesById.a).toBeUndefined();
        expect(await store.getState().loadMessages('a')).toEqual(history.data.messages);
    }
);
it('网络失败可重试，真实空历史可缓存，同一会话并发读取仅发一次请求', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    api.fetchConversationApi
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce({ code: 0, data: { id: 'a', messages: [] } });
    const first = store.getState().loadMessages('a');
    expect(store.getState().loadMessages('a')).toBe(first);
    expect(await first).toBeNull();
    expect(await store.getState().loadMessages('a')).toEqual([]);
    expect(await store.getState().loadMessages('a')).toEqual([]);
    expect(api.fetchConversationApi).toHaveBeenCalledTimes(2);
});
it.each(['delete', 'clear', 'reload'])('晚到的历史不会撤销 %s', async (action) => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    let resolve!: (value: unknown) => void;
    api.fetchConversationApi
        .mockReturnValueOnce(
            new Promise((done) => {
                resolve = done;
            })
        )
        .mockResolvedValueOnce(history);
    api.deleteConversationApi.mockResolvedValue({ code: 0 });
    api.clearConversationsApi.mockResolvedValue({ code: 0 });
    const pending = store.getState().loadMessages('a');
    await Promise.resolve();
    if (action === 'delete') await store.getState().deleteConversation('a');
    if (action === 'clear') await store.getState().clearAll();
    if (action === 'reload') await store.getState().reloadMessages('a');
    resolve({ code: 0, data: { id: 'a', messages: [] } });
    await pending;
    expect(store.getState().messagesById.a).toEqual(action === 'reload' ? history.data.messages : undefined);
});

it('回收闲置历史后仍保留侧栏提示，再次访问从后端重新读取', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const actions = store.getState();
    api.fetchConversationApi
        .mockResolvedValueOnce({
            code: 0,
            data: {
                id: 'a',
                messages: [{ id: 'last', role: 'assistant', parts: [], metadata: { stopReason: 'error' } }]
            }
        })
        .mockResolvedValueOnce(history);
    await actions.loadMessages('a');
    actions.setCurrentConversation('a');
    actions.releaseHistory('a');
    expect(store.getState().messagesById.a).toHaveLength(1);
    actions.setCurrentConversation(null);
    actions.releaseHistory('a');
    expect(store.getState().messagesById.a).toBeUndefined();
    expect(store.getState().attentionById.get('a')).toBe('failed');
    expect(await actions.loadMessages('a')).toEqual(history.data.messages);
    expect(store.getState().attentionById.has('a')).toBe(false);
    expect(api.fetchConversationApi).toHaveBeenCalledTimes(2);
});
it('写入未完成或失败时保留本地版本，旧版成功不能误清新消息', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const actions = store.getState();
    const ok = { code: 0, data: { id: 'a' } };
    api.saveConversationApi.mockResolvedValueOnce(ok).mockResolvedValueOnce({ code: 500 }).mockResolvedValueOnce(ok);
    actions.addConversation({ id: 'a', title: '测试', createdAt: 1, updatedAt: 1, messages: [] });
    const latest = [{ id: 'm', role: 'user' as const, content: '测试', parts: [] }];
    actions.replaceMessages('a', latest);
    actions.releaseHistory('a');
    expect(store.getState().messagesById.a).toBe(latest);
    await Promise.resolve();
    actions.releaseHistory('a');
    expect(store.getState().messagesById.a).toBe(latest);
    actions.replaceMessages('a', [...latest]);
    await Promise.resolve();
    actions.releaseHistory('a');
    expect(store.getState().messagesById.a).toBeUndefined();
});

it('页面离开取消独占读取，后台恢复共享读取时继续加载', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    api.fetchConversationApi.mockResolvedValue(history);
    const route = new AbortController();
    const abandoned = store.getState().loadMessages('a', route.signal);
    await Promise.resolve();
    route.abort();
    expect(api.fetchConversationApi.mock.calls[0][2].aborted).toBe(true);
    expect(await abandoned).toBeNull();
    expect(store.getState().messagesById.a).toBeUndefined();
    const next = new AbortController();
    const pending = store.getState().loadMessages('a', next.signal);
    expect(store.getState().loadMessages('a')).toBe(pending);
    next.abort();
    expect(await pending).toEqual(history.data.messages);
});

it.each(['delete', 'clear', 'rewind', 'newer', 'stream'])('重载晚于 %s 时不覆盖状态', async (action) => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    let finish!: (value: unknown) => void;
    api.fetchConversationApi
        .mockReturnValueOnce(
            new Promise((done) => {
                finish = done;
            })
        )
        .mockResolvedValueOnce(history);
    api.deleteConversationApi.mockResolvedValue({ code: 0 });
    api.clearConversationsApi.mockResolvedValue({ code: 0 });
    const state = store.getState();
    let idle = true;
    const old = state.reloadMessages('a', () => idle);
    if (action === 'delete') await state.deleteConversation('a');
    if (action === 'clear') await state.clearAll();
    if (action === 'rewind') state.invalidateRewoundHistory({ id: 'a', title: '测试', createdAt: 1, updatedAt: 2 });
    if (action === 'newer') await state.reloadMessages('a');
    if (action === 'stream') idle = false;
    finish({ code: 0, data: { id: 'a', messages: [] } });
    expect(await old).toBeNull();
    expect(store.getState().messagesById.a).toEqual(action === 'newer' ? history.data.messages : undefined);
});

it.each(['delete', 'clear', 'failed'])('列表晚于 %s 返回时仅排除确认删除的记录', async (action) => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const state = store.getState();
    let finish!: (value: unknown) => void;
    api.fetchConversationsApi.mockReturnValueOnce(
        new Promise((done) => {
            finish = done;
        })
    );
    api.deleteConversationApi.mockResolvedValue({ code: action === 'failed' ? 500 : 0 });
    api.clearConversationsApi.mockResolvedValue({ code: 0 });
    const pending = state.refreshList();
    if (action === 'clear') await state.clearAll();
    else await state.deleteConversation('a');
    finish({ code: 0, data: [{ id: 'a' }, { id: 'b' }] });
    await pending;
    expect(store.getState().conversations.map((row) => row.id)).toEqual(
        action === 'clear' ? [] : action === 'failed' ? ['a', 'b'] : ['b']
    );
    expect(store.getState().listStatus).toBe('ready');
});

it.each(['delete', 'clear'])('等待建档和轮末保存都结束再执行 %s，拒绝重复提交', async (mode) => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const actions = store.getState();
    const writes: Array<(value: unknown) => void> = [];
    api.saveConversationApi.mockImplementation(() => new Promise((resolve) => writes.push(resolve)));
    const remove = mode === 'delete' ? api.deleteConversationApi : api.clearConversationsApi;
    remove.mockResolvedValue({ code: 0 });
    actions.addConversation({ id: 'a', title: '测试', createdAt: 1, updatedAt: 1, messages: [] });
    actions.replaceMessages('a', [{ role: 'user', id: 'm', content: '测试', parts: [] }]);
    const pending = mode === 'delete' ? actions.deleteConversation('a') : actions.clearAll();
    expect(await actions.deleteConversation('a')).toBe(false);
    expect(await actions.clearAll()).toBe(false);
    writes[1]({ code: 0, data: { id: 'a' } });
    await Promise.resolve();
    expect(remove).not.toHaveBeenCalled();
    writes[0]({ code: 500 });
    expect(await pending).toBe(true);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(store.getState().messagesById.a).toBeUndefined();
    expect(store.getState().removal).toBeNull();
});

it('退出检查覆盖后台会话的输入和附件，空白草稿不打扰退出', async () => {
    const { hasUnsavedChatWork, useChatStore: store } = await import('@/stores/chatStore');
    const { useComposerDraftStore: drafts } = await import('@/stores/composerDraftStore');
    store.getState().setCurrentConversation('other');
    drafts.getState().update('a', () => ({ text: '   ', attachments: [] }));
    expect(hasUnsavedChatWork()).toBe(false);
    drafts.getState().update('a', (draft) => ({ ...draft, text: '未发送' }));
    expect(hasUnsavedChatWork()).toBe(true);
    drafts.getState().update('a', () => ({
        text: '',
        attachments: [{ uid: '1', filename: '笔记', mediaType: 'text/plain', size: 30, status: 'uploading' }]
    }));
    expect(hasUnsavedChatWork()).toBe(true);
    drafts.getState().forget('a');
    expect(hasUnsavedChatWork()).toBe(false);
});
it('退出检查区分已读历史、在途保存、保存失败和成功重写', async () => {
    const { hasUnsavedChatWork, useChatStore: store } = await import('@/stores/chatStore');
    const actions = store.getState();
    api.fetchConversationApi.mockResolvedValue(history);
    await actions.loadMessages('a');
    expect(hasUnsavedChatWork()).toBe(false);
    const ok = { code: 0, data: { id: 'b' } };
    api.saveConversationApi.mockResolvedValueOnce(ok).mockResolvedValueOnce({ code: 500 }).mockResolvedValueOnce(ok);
    actions.addConversation({ id: 'b', title: '测试', createdAt: 1, updatedAt: 1, messages: [] });
    expect(hasUnsavedChatWork()).toBe(true);
    await vi.waitFor(() => expect(hasUnsavedChatWork()).toBe(false));
    const msg = { role: 'user' as const, content: '未保存', id: 'msg', parts: [] };
    actions.replaceMessages('b', [msg]);
    await Promise.resolve();
    await Promise.resolve();
    expect(hasUnsavedChatWork()).toBe(true);
    actions.replaceMessages('b', [msg]);
    await vi.waitFor(() => expect(hasUnsavedChatWork()).toBe(false));
});

it.each(['evicted', 'active', 'reopened', 'failed', 'changed'])(
    '延迟保存后只回收仍被淘汰的原始历史 %s',
    async (mode) => {
        const { useChatStore: store } = await import('@/stores/chatStore');
        const actions = store.getState();
        let finish!: (value: unknown) => void;
        api.saveConversationApi.mockReturnValueOnce(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        const messages = [{ id: 'one', role: 'user' as const, content: '原文', parts: [] }];
        actions.addConversation({ id: 'a', title: '测试', createdAt: 1, updatedAt: 1, messages });
        let reopened = false;
        actions.releaseHistory('a', () => !reopened);
        expect(store.getState().messagesById.a).toBe(messages);
        if (mode === 'active') actions.setCurrentConversation('a');
        if (mode === 'reopened') reopened = true;
        const next = [{ ...messages[0], id: 'two' }];
        if (mode === 'changed') {
            api.saveConversationApi.mockResolvedValueOnce({ code: 0, data: { id: 'a' } });
            actions.replaceMessages('a', next);
        }
        finish({ code: mode === 'failed' ? 500 : 0, data: { id: 'a' } });
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(store.getState().messagesById.a).toBe(
            mode === 'evicted' ? undefined : mode === 'changed' ? next : messages
        );
    }
);

it('旧列表保留新建、移动、风格清空，同时接受其他会话和未改动的字段', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const row = { id: 'a', title: '原名', personaId: 'old', createdAt: 1, updatedAt: 2 };
    store.setState({ conversations: [row] });
    let finish!: (v: unknown) => void;
    api.fetchConversationsApi.mockReturnValueOnce(
        new Promise((r) => {
            finish = r;
        })
    );
    const actions = store.getState();
    const refresh = actions.refreshList();
    api.saveConversationApi.mockResolvedValueOnce({ code: 0, data: { id: 'b' } });
    actions.addConversation({ ...row, id: 'b', messages: [] });
    api.moveConversationApi.mockResolvedValueOnce({ code: 0, data: { ...row, projectId: 'p', updatedAt: 5 } });
    api.setConversationPersonaApi.mockResolvedValueOnce({
        code: 0,
        data: { ...row, personaId: undefined, updatedAt: 6 }
    });
    await actions.moveConversation('a', 'p');
    await actions.setConversationPersona('a', null);
    finish({
        code: 0,
        data: [
            { ...row, title: '新标题' },
            { ...row, id: 'c' }
        ]
    });
    await refresh;
    expect(store.getState().conversations).toMatchObject([
        { id: 'b' },
        { id: 'a', projectId: 'p', title: '新标题', personaId: undefined, updatedAt: 6 },
        { id: 'c' }
    ]);
});

it('同会话按序修改，失败不阻塞下一次，其他会话可以并行，退出等待全部完成', async () => {
    const { useChatStore: store, hasUnsavedChatWork } = await import('@/stores/chatStore');
    const row = { id: 'a', title: '原名', createdAt: 1, updatedAt: 2 };
    store.setState({ conversations: [row, { ...row, id: 'b' }] });
    let finish!: (v: unknown) => void;
    api.setConversationPersonaApi
        .mockReturnValueOnce(
            new Promise((r) => {
                finish = r;
            })
        )
        .mockResolvedValueOnce({ code: 0, data: { ...row, personaId: 'second' } });
    api.renameConversationApi.mockResolvedValueOnce({
        code: 0,
        data: { ...row, id: 'b', title: '用户命名', titleAuto: true }
    });
    const actions = store.getState();
    const first = actions.setConversationPersona('a', 'first');
    const second = actions.setConversationPersona('a', 'second');
    expect(await actions.renameConversation('b', '用户命名')).toBe(true);
    actions.applyGeneratedTitle('b', '迟到标题');
    expect(api.setConversationPersonaApi).toHaveBeenCalledTimes(1);
    expect(hasUnsavedChatWork()).toBe(true);
    finish({ code: 500 });
    expect(await Promise.all([first, second])).toEqual([false, true]);
    expect(store.getState().conversations).toMatchObject([{ personaId: 'second' }, { title: '用户命名' }]);
    expect(hasUnsavedChatWork()).toBe(false);
});

it.each([true, false])('排队修改只沿用自身成功写入的原值，第一次冲突 %s', async (conflict) => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const initial = { id: 'a', title: '示例', createdAt: 1, updatedAt: 1 };
    store.setState({ conversations: [initial] });
    api.fetchConversationsApi.mockResolvedValue({ code: 0, data: [{ ...initial, projectId: 'remote' }] });
    api.moveConversationApi.mockImplementation(async (_id, projectId, expected) => {
        if (conflict && expected !== 'remote') return { code: 409 };
        return { code: 0, data: { ...initial, projectId } };
    });
    const actions = store.getState();
    await Promise.all([actions.moveConversation('a', 'first'), actions.moveConversation('a', 'second')]);
    expect(api.moveConversationApi).toHaveBeenNthCalledWith(2, 'a', 'second', conflict ? null : 'first');
    expect(store.getState().conversations[0]?.projectId).toBe(conflict ? 'remote' : 'second');
    expect(await actions.moveConversation('a', 'retry')).toBe(true);
});

it('保存使用已读取的消息顺序，合并结果同步视图且不被视为未保存', async () => {
    const { useChatStore: store, hasUnsavedChatWork } = await import('@/stores/chatStore');
    store.setState({ conversations: [{ id: 'a', title: '测试', createdAt: 1, updatedAt: 1 }] });
    api.fetchConversationApi.mockResolvedValueOnce(history);
    const actions = store.getState();
    const loaded = (await actions.loadMessages('a'))!;
    const local = [...loaded, { ...loaded[0]!, id: 'local' }];
    const mergedMessages = [...loaded, { ...loaded[0]!, id: 'peer' }, local[1]!];
    api.saveConversationApi.mockResolvedValueOnce({ code: 0, data: { id: 'a', mergedMessages } });
    const sync = vi.fn();
    actions.replaceMessages('a', local, sync);
    expect(api.saveConversationApi).toHaveBeenCalledWith('a', expect.objectContaining({ baseMessageIds: ['m1'] }));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(store.getState().messagesById.a).toBe(mergedMessages);
    expect(sync).toHaveBeenCalledWith(mergedMessages);
    expect(hasUnsavedChatWork()).toBe(false);
});

it('草稿模型随首条消息建档，恢复后切换立即写入，跟随默认不固定具体模型', async () => {
    const { useChatStore: store, waitForModelSelection } = await import('@/stores/chatStore');
    const { useModelStore } = await import('@/stores/modelStore');
    const row = { id: 'a', title: 'A', createdAt: 1, updatedAt: 2 };
    useModelStore.getState().choose('a', 'one/org/model');
    api.saveConversationApi.mockResolvedValue({ code: 0, data: row });
    store.getState().addConversation({ ...row, messages: [] });
    expect(api.saveConversationApi).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({ modelRef: 'one/org/model' }),
        true
    );
    expect(useModelStore.getState().byId.a).toBeUndefined();
    api.fetchConversationsApi.mockResolvedValueOnce({
        code: 0,
        data: [
            { ...row, modelRef: 'one/org/model' },
            { ...row, id: 'b' }
        ]
    });
    await store.getState().refreshList();
    api.setConversationModelApi
        .mockResolvedValueOnce({ code: 0, data: { ...row, modelRef: 'two/b' } })
        .mockResolvedValueOnce({ code: 0, data: row });
    void store.getState().setConversationModel('a', 'two/b');
    await waitForModelSelection('a');
    expect(store.getState().conversations[0].modelRef).toBe('two/b');
    expect(store.getState().conversations[1].modelRef).toBeUndefined();
    await store.getState().setConversationModel('a', null);
    expect(api.setConversationModelApi).toHaveBeenLastCalledWith('a', null, 'two/b');
    expect(store.getState().conversations[0].modelRef).toBeUndefined();
});
