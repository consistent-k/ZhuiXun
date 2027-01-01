import { afterEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
    fetchActiveStreamsApi: vi.fn(),
    fetchConversationsApi: vi.fn(),
    saveConversationApi: vi.fn(),
    fetchConversationApi: vi.fn(),
    release: vi.fn()
}));
vi.mock('@/services', () => api);
vi.mock('@/utils/request', () => ({ API_BASE_URL: 'http://mock.invalid', authHeaders: () => ({}) }));
vi.mock('@/stores/appConfigStore', () => ({ useAppConfigStore: { getState: () => ({}) } }));
vi.mock('@/stores/projectStore', () => ({ useProjectStore: { getState: () => ({}) } }));
vi.mock('@/stores/workspacePanelStore', () => ({
    useWorkspacePanelStore: { getState: () => ({ release: api.release }) }
}));
function pendingResponse() {
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.resetAllMocks();
});

it('并发恢复结束后无需再次切换即可回收空闲历史，保留当前及未完成实例', async () => {
    const ids = Array.from({ length: 64 }, (_, i) => 'session-' + i);
    const responses = ids.map(() => pendingResponse());
    let cursor = 0;
    vi.stubGlobal(
        'fetch',
        vi.fn(() => responses[cursor++].promise)
    );
    api.fetchActiveStreamsApi.mockResolvedValue({ code: 0, data: { ids } });
    api.fetchConversationApi.mockImplementation(async (id: string) => ({
        code: 0,
        data: { id, messages: [{ id: 'user', role: 'user', parts: [{ type: 'text', text: id }], content: id }] }
    }));
    const { useChatStore: store } = await import('@/stores/chatStore');
    const { chatRegistry } = await import('@/stores/chatRegistry');
    store.getState().setCurrentConversation(ids[0]);
    await chatRegistry.resumeActive();
    await vi.waitFor(() => expect(cursor).toBe(ids.length));
    expect(Object.keys(store.getState().messagesById)).toHaveLength(64);
    expect(api.release).not.toHaveBeenCalled();
    responses[0].resolve(new Response(null, { status: 204 }));
    for (const response of responses.slice(2)) response.resolve(new Response(null, { status: 204 }));
    await vi.waitFor(() => expect(Object.keys(store.getState().messagesById)).toHaveLength(20), { timeout: 1000 });
    expect(store.getState().messagesById[ids[0]]).toBeDefined();
    expect(store.getState().messagesById[ids[1]]).toBeDefined();
    expect(api.release).toHaveBeenCalledTimes(44);
    responses[1].resolve(new Response(null, { status: 204 }));
});

it('普通并发发送完成后回收，不中断仍在请求的后台会话', async () => {
    const ids = Array.from({ length: 36 }, (_, i) => 'request-' + i);
    const responses = ids.map(() => pendingResponse());
    let cursor = 0;
    vi.stubGlobal(
        'fetch',
        vi.fn(() => responses[cursor++].promise)
    );
    const { useChatStore: store } = await import('@/stores/chatStore');
    const { chatRegistry } = await import('@/stores/chatRegistry');
    store.getState().setCurrentConversation(ids[0]);
    const jobs = ids.map((id) =>
        chatRegistry.acquire(id).sendMessage({ id: 'user-' + id, parts: [{ type: 'text', text: '测试' }] })
    );
    await vi.waitFor(() => expect(cursor).toBe(ids.length));
    expect(chatRegistry.getStreamingIds().size).toBe(36);
    expect(api.release).not.toHaveBeenCalled();
    const finish = () =>
        new Response('data: {"type":"start"}\n\ndata: {"type":"finish"}\n\ndata: [DONE]\n\n', {
            headers: { 'Content-Type': 'text/event-stream' }
        });
    for (const [i, response] of responses.entries()) if (i !== 1) response.resolve(finish());
    await Promise.all(jobs.filter((_, i) => i !== 1));
    expect(chatRegistry.getStreamingIds()).toEqual(new Set([ids[1]]));
    expect(api.release).toHaveBeenCalledTimes(16);
    expect(api.release).not.toHaveBeenCalledWith(ids[0]);
    expect(api.release).not.toHaveBeenCalledWith(ids[1]);
    responses[1].resolve(finish());
    await jobs[1];
    expect(chatRegistry.getStreamingIds().size).toBe(0);
});

it('连续切换 1000 次只保留最近 20 个会话，已淘汰的实例不再发布状态', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const { chatRegistry } = await import('@/stores/chatRegistry');
    api.fetchConversationApi.mockImplementation(async (id: string) => ({
        code: 0,
        data: { id, messages: [{ id: 'user', role: 'user', parts: [{ type: 'text', text: id }], content: id }] }
    }));
    const visit = async (id: string) => {
        store.getState().setCurrentConversation(id);
        await store.getState().loadMessages(id);
        return chatRegistry.acquire(id);
    };
    const first = await visit('c0');
    for (let i = 1; i < 1000; i++) await visit('c' + i);
    expect(Object.keys(store.getState().messagesById)).toEqual(Array.from({ length: 20 }, (_, i) => 'c' + (980 + i)));
    expect(api.release).toHaveBeenCalledTimes(980);
    const listener = vi.fn();
    const unsubscribe = chatRegistry.subscribe(listener);
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(null, { status: 204 }))
    );
    await first.sendMessage({ id: 'test', parts: [{ type: 'text', text: '离线测试' }] });
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
    expect(await visit('c0')).not.toBe(first);
    expect(api.fetchConversationApi).toHaveBeenCalledTimes(1001);
});

it('同 id 实例重建后，旧流的迟到收尾不能清除新一轮的状态', async () => {
    const response = pendingResponse();
    vi.stubGlobal(
        'fetch',
        vi.fn(() => response.promise)
    );
    const { useChatStore: store } = await import('@/stores/chatStore');
    const { chatRegistry } = await import('@/stores/chatRegistry');
    const old = chatRegistry.acquire('same');
    const sent = old.sendMessage({ id: 'old', parts: [{ type: 'text', text: '旧请求' }] });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    chatRegistry.dispose('same');
    expect(chatRegistry.acquire('same')).not.toBe(old);
    store.getState().setCompacting('same', true);
    store.getState().setRetrying('same', { phase: 'start', attempt: 2 });
    response.resolve(
        new Response('data: {"type":"start"}\n\ndata: {"type":"finish"}\n\ndata: [DONE]\n\n', {
            headers: { 'Content-Type': 'text/event-stream' }
        })
    );
    await sent;
    expect(store.getState().compactingById.same).toBe(true);
    expect(store.getState().retryingById.same?.attempt).toBe(2);
});

it('压缩和重试结束后不保留空状态键', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const actions = store.getState();
    actions.setCompacting('test', true);
    actions.setRetrying('test', { phase: 'start' });
    actions.setCompacting('test', false);
    actions.setRetrying('test', undefined);
    expect(Object.keys(store.getState().compactingById)).toEqual([]);
    expect(Object.keys(store.getState().retryingById)).toEqual([]);
});

it('流式快照仅在成员变化时换引用，订阅前发生的提交可立即读取', async () => {
    const response = pendingResponse();
    vi.stubGlobal(
        'fetch',
        vi.fn(() => response.promise)
    );
    const { chatRegistry } = await import('@/stores/chatRegistry');
    const idle = chatRegistry.getStreamingIds();
    const chat = chatRegistry.acquire('a');
    expect(chatRegistry.getStreamingIds()).toBe(idle);
    const sent = chat.sendMessage({ id: 'a', parts: [{ type: 'text', text: '快照' }] });
    const active = chatRegistry.getStreamingIds();
    expect(active).toEqual(new Set(['a']));
    expect(chatRegistry.getStreamingIds()).toBe(active);
    expect(idle.size).toBe(0);
    response.resolve(
        new Response('data: {"type":"start"}\n\ndata: {"type":"finish"}\n\ndata: [DONE]\n\n', {
            headers: { 'Content-Type': 'text/event-stream' }
        })
    );
    await sent;
    expect(chatRegistry.getStreamingIds().size).toBe(0);
    expect(active.size).toBe(1);
});

it('手动压缩没有 SDK 流状态，超限时保留进行中的实例并在压缩完成时补做回收', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const { chatRegistry } = await import('@/stores/chatRegistry');
    for (let i = 0; i < 21; i++) {
        const id = 'manual-' + i;
        chatRegistry.acquire(id);
        store.getState().setCompacting(id, true);
    }
    await Promise.resolve();
    expect(api.release).not.toHaveBeenCalled();
    expect(Object.keys(store.getState().compactingById)).toHaveLength(21);
    store.getState().setCompacting('manual-4', false);
    await vi.waitFor(() => expect(api.release).toHaveBeenCalledWith('manual-4'));
    expect(api.release).toHaveBeenCalledTimes(1);
});

it.each([true, false])('完整提问断流后合法回答仅续跑一次，跨轮复用 ID %s', async (reuse) => {
    const { chatRegistry } = await import('@/stores/chatRegistry');
    const { canAnswerQuestion, collectPendingInteractions } = await import('@/chat/interactions');
    const input = {
        questions: [
            {
                question: '选择主题',
                header: '主题',
                options: ['浅色', '深色'].map((label) => ({ label, description: label }))
            }
        ]
    };
    const stream = (...chunks: unknown[]) =>
        new Response(chunks.map((chunk) => 'data: ' + JSON.stringify(chunk) + '\n\n').join(''), {
            headers: { 'Content-Type': 'text/event-stream' }
        });
    const post = vi
        .fn()
        .mockResolvedValueOnce(
            stream(
                { type: 'start', messageId: 'assistant' },
                { type: 'start-step' },
                { type: 'tool-input-available', toolName: 'askUserQuestion', toolCallId: 'question', input }
            )
        )
        .mockResolvedValueOnce(stream({ type: 'start' }, { type: 'finish' }));
    vi.stubGlobal('fetch', post);
    const chat = chatRegistry.acquire('interrupted');
    expect(canAnswerQuestion('submitted')).toBe(false);
    expect(canAnswerQuestion('streaming')).toBe(false);
    // 模拟上轮模型复用了同一个调用 ID，但提问内容不同。
    if (reuse)
        chat.messages = [
            {
                id: 'prior',
                role: 'assistant',
                parts: [
                    {
                        type: 'tool-askUserQuestion',
                        toolCallId: 'question',
                        state: 'output-available',
                        input: { questions: [] },
                        output: { answers: [] }
                    }
                ]
            }
        ];
    await chat.sendMessage({ text: '设置主题' });
    expect(chat.status).toBe('error');
    expect(canAnswerQuestion(chat.status)).toBe(true);
    expect(collectPendingInteractions(chat.messages)).toHaveLength(1);
    await expect(chatRegistry.answerQuestion(chat.id, 'question', { answers: [] })).rejects.toThrow('答案不完整');
    expect(chat.status).toBe('error');
    expect(post).toHaveBeenCalledTimes(1);
    const respond = () =>
        chatRegistry.answerQuestion(chat.id, 'question', {
            answers: [{ questionIndex: 0, question: '选择主题', selectedOptions: ['深色'] }]
        });
    const first = respond();
    await expect(respond()).rejects.toThrow();
    await first;
    if (reuse) expect(chat.messages[0].parts[0]).toMatchObject({ output: { answers: [] } });
    await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(chat.status).toBe('ready'));
    expect(post).toHaveBeenCalledTimes(2);
    expect(collectPendingInteractions(chat.messages)).toHaveLength(0);
    expect(
        JSON.parse(post.mock.calls[1][1].body).messages.at(-1).parts.at(-1).output.answers[0].selectedOptions
    ).toEqual(['深色']);
});

const original = [
    { id: 'q', role: 'user', content: '原问题' },
    { id: 'a', role: 'assistant', content: '原回复' }
];
async function seed() {
    const { useChatStore: store } = await import('@/stores/chatStore');
    api.fetchConversationApi.mockResolvedValue({ code: 0, data: { id: 'history', messages: original } });
    store.setState({ conversations: [{ id: 'history', title: '会话', createdAt: 1, updatedAt: 1 }] });
    await store.getState().loadMessages('history');
    return store;
}

it.each(['edit', 'send'])('旧窗口发生 409 时不通过 PUT 重写回滚历史 %s', async (mode) => {
    const store = await seed();
    const { chatRegistry } = await import('@/stores/chatRegistry');
    const chat = chatRegistry.acquire('history');
    const post = vi
        .fn()
        .mockResolvedValue(Response.json({ code: 409, message: '会话历史已变更，请重新加载' }, { status: 409 }));
    vi.stubGlobal('fetch', post);
    if (mode === 'edit') expect(await chatRegistry.replaceReply(chat, 'a', '新问题')).toBe(false);
    else await chat.sendMessage({ text: '新问题' });
    const body = JSON.parse(post.mock.calls[0][1].body);
    expect(body.baseMessageIds).toEqual(['q', 'a']);
    expect(body.expectedReplyId).toBe(mode === 'edit' ? 'a' : undefined);
    expect(chat.error?.message).toBe('会话历史已变更，请重新加载');
    expect(store.getState().messagesById.history).toEqual(original);
    expect(api.saveConversationApi).not.toHaveBeenCalled();
    if (mode === 'edit') expect(chat.messages.map((m) => m.id)).toEqual(['q', 'a']);
});

it('编辑期间重新连接，回放结束读取原子替换结果，不提交拼接出的历史', async () => {
    await seed();
    const { chatRegistry } = await import('@/stores/chatRegistry');
    const saved = [
        { id: 'q', role: 'user', content: '新问题' },
        { id: 'b', role: 'assistant', content: '新回复' }
    ];
    api.fetchActiveStreamsApi.mockResolvedValue({ code: 0, data: { ids: ['history'] } });
    api.fetchConversationApi.mockResolvedValue({ code: 0, data: { id: 'history', messages: saved } });
    const response = new Response(
        'data: {"type":"start","messageId":"b"}\n\ndata: {"type":"finish"}\n\ndata: [DONE]\n\n',
        {
            headers: { 'Content-Type': 'text/event-stream' }
        }
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    await chatRegistry.resumeActive();
    const chat = chatRegistry.acquire('history');
    await vi.waitFor(() => expect(chat.messages.map((m) => m.id)).toEqual(['q', 'b']));
    expect(chat.messages[0].parts[0]).toMatchObject({ text: '新问题' });
    expect(api.saveConversationApi).not.toHaveBeenCalled();
});

it('替换后的 PUT 失败，下一轮仍使用服务端的新回答 ID', async () => {
    const store = await seed();
    const { confirmedMessageIds } = await import('@/stores/chatStore');
    api.saveConversationApi.mockRejectedValueOnce(new Error('offline'));
    const previous = store.getState().messagesById.history!;
    const revised = [previous[0], { ...previous[1], id: 'b' }];
    store.getState().replaceMessages('history', revised);
    expect(api.saveConversationApi).toHaveBeenCalledWith(
        'history',
        expect.objectContaining({ baseMessageIds: ['q', 'a'] })
    );
    expect(confirmedMessageIds(revised)).toEqual(['q', 'b']);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(confirmedMessageIds(store.getState().messagesById.history)).toEqual(['q', 'b']);
});

it('重连 GET 返回 204 时重新读取已完成的普通回复，不把旧快照写回', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const { chatRegistry } = await import('@/stores/chatRegistry');
    store.setState({ conversations: [{ id: 'history', title: '会话', createdAt: 1, updatedAt: 1 }] });
    api.fetchActiveStreamsApi.mockResolvedValue({ code: 0, data: { ids: ['history'] } });
    api.fetchConversationApi
        .mockResolvedValueOnce({ code: 0, data: { id: 'history', messages: original.slice(0, 1) } })
        .mockResolvedValueOnce({ code: 0, data: { id: 'history', messages: original } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await chatRegistry.resumeActive();
    const chat = chatRegistry.acquire('history');
    await vi.waitFor(() => expect(chat.messages.map((m) => m.id)).toEqual(['q', 'a']));
    expect(api.saveConversationApi).not.toHaveBeenCalled();
});

it('活动流查询失败可再试，重复挂载合并请求，成功后再次查询新活动流', async () => {
    const { chatRegistry } = await import('@/stores/chatRegistry');
    api.fetchActiveStreamsApi
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue({ code: 0, data: { ids: [] } });
    await Promise.all([chatRegistry.resumeActive(), chatRegistry.resumeActive()]);
    await chatRegistry.resumeActive();
    await chatRegistry.resumeActive();
    expect(api.fetchActiveStreamsApi).toHaveBeenCalledTimes(3);
});

it('活动查询成功但回放连接断网，恢复后只重试失败项并核对已结束的历史', async () => {
    const store = await seed();
    const { chatRegistry } = await import('@/stores/chatRegistry');
    api.fetchActiveStreamsApi.mockResolvedValue({ code: 0, data: { ids: ['history'] } });
    const fetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    await chatRegistry.resumeActive();
    const chat = chatRegistry.acquire('history');
    await vi.waitFor(() => expect(chat.status).toBe('error'));
    api.fetchConversationApi.mockResolvedValue({
        code: 0,
        data: { id: 'history', messages: [original[0], { ...original[1], id: 'updated' }] }
    });
    await Promise.all([chatRegistry.resumeActive(), chatRegistry.resumeActive()]);
    await vi.waitFor(() => expect(store.getState().messagesById.history?.at(-1)?.id).toBe('updated'));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(api.saveConversationApi).not.toHaveBeenCalled();
});

it.each([true, false])('子智能体复用聊天流，审批暂停=%s 时保留进度，正常结束清理', async (paused) => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(
        new ReadableStream<Uint8Array>({
            start(c) {
                stream = c;
            }
        }),
        { headers: { 'Content-Type': 'text/event-stream' } }
    );
    vi.stubGlobal(
        'fetch',
        vi.fn(async () => response)
    );
    const { chatRegistry } = await import('@/stores/chatRegistry');
    const { useAgentProgressStore } = await import('@/stores/agentProgressStore');
    const chat = chatRegistry.acquire('progress');
    const sent = chat.sendMessage({ id: 'user', parts: [{ type: 'text', text: '测试' }] });
    const row = {
        id: 'run',
        agentId: 'agent',
        name: '校对',
        description: '核对材料',
        state: 'running',
        createdAt: 1,
        steps: 0
    };
    const send = (part: unknown) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(part) + '\n\n'));
    send({ type: 'start' });
    for (const data of [null, {}, { ...row, result: {} }, { ...row, state: 'unknown' }])
        send({ type: 'data-agent-progress', transient: true, data });
    send({ type: 'data-agent-progress', transient: true, data: row });
    await vi.waitFor(() => expect(useAgentProgressStore.getState().sessions.get('progress')).toEqual([row]));
    if (paused) {
        send({ type: 'tool-input-available', toolCallId: 'call', toolName: 'Bash', input: { command: 'echo ok' } });
        send({ type: 'tool-approval-request', approvalId: 'approval', toolCallId: 'call' });
    }
    send({ type: 'finish' });
    stream.close();
    await sent;
    expect(useAgentProgressStore.getState().sessions.has('progress')).toBe(paused);
    expect(JSON.stringify(chat.messages)).not.toContain('data-agent-progress');
    expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([true, false])('非当前会话后台更新后切回重新加载详情，列表已返回 %s', async (listed) => {
    const { useChatStore: S } = await import('@/stores/chatStore');
    const { chatRegistry: R } = await import('@/stores/chatRegistry');
    const a = S.getState();
    const advance = (t: number) =>
        api.fetchConversationsApi.mockResolvedValue({
            code: 0,
            data: [
                { id: 'a', updatedAt: t, title: 'a' },
                { id: 'b', updatedAt: t, title: 'b' }
            ]
        });
    const saved = [{ id: 'm1', role: 'user', content: 'question' }];
    api.fetchActiveStreamsApi.mockResolvedValue({ code: 0, data: { ids: [] } });
    api.fetchConversationApi.mockImplementation(async (id: string) => ({
        code: 0,
        data: { id, messages: id === 'a' ? [...saved] : [] }
    }));
    async function visit(id: string) {
        a.setCurrentConversation(id);
        if (!S.getState().messagesById[id]) await a.loadMessages(id);
        return R.acquire(id);
    }
    advance(1);
    await a.refreshList();
    await visit('a');
    await visit('b');
    saved.push({ id: 'm2', role: 'assistant', content: 'answer' });
    advance(2);
    if (listed) await a.refreshList();
    else R.invalidateBackgroundHistory('a');
    await R.resumeActive();
    const current = await visit('a');
    expect(current.messages).toHaveLength(2);
});

it('同一会话结束后可恢复另一轮流', async () => {
    const { useChatStore: store } = await import('@/stores/chatStore');
    const { chatRegistry } = await import('@/stores/chatRegistry');
    store.setState({ conversations: [{ id: 'history', title: 'a', createdAt: 1, updatedAt: 1 }] });
    const active = { code: 0, data: { ids: ['history'] } };
    api.fetchActiveStreamsApi
        .mockResolvedValueOnce(active)
        .mockResolvedValueOnce({ code: 0, data: { ids: [] } })
        .mockResolvedValueOnce(active);
    api.fetchConversationApi.mockResolvedValue({ code: 0, data: { id: 'history', messages: [] } });
    const f = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', f);
    await chatRegistry.resumeActive();
    await vi.waitFor(() => expect(api.fetchConversationApi).toHaveBeenCalledTimes(2));
    await chatRegistry.resumeActive();
    await chatRegistry.resumeActive();
    await new Promise((r) => setImmediate(r));
    expect(f).toHaveBeenCalledTimes(2);
});

it.each(['confirmed', 'failed', 'reopened'])('后台更新等待本地保存 %s，确认后只淘汰空闲副本', async (mode) => {
    const store = await seed();
    const { chatRegistry: R } = await import('@/stores/chatRegistry');
    const state = store.getState();
    state.setCurrentConversation('history');
    const chat = R.acquire('history');
    let resolve!: (data: unknown) => void;
    const write = new Promise<unknown>((done) => {
        resolve = done;
    });
    api.saveConversationApi.mockReturnValueOnce(write);
    const local = [...state.messagesById.history!];
    state.replaceMessages('history', local);
    state.setCurrentConversation('other');
    R.invalidateBackgroundHistory('history');
    expect(store.getState().messagesById.history).toBe(local);
    if (mode === 'reopened') state.setCurrentConversation('history');
    resolve({ code: mode === 'failed' ? 500 : 0, data: { id: 'history' } });
    await new Promise((r) => setImmediate(r));
    if (mode !== 'confirmed') {
        expect(store.getState().messagesById.history).toBe(local);
        expect(R.acquire('history')).toBe(chat);
        return;
    }
    expect(store.getState().messagesById.history).toBeUndefined();
    state.setCurrentConversation('history');
    api.fetchConversationApi.mockResolvedValueOnce({ code: 0, data: { id: 'history', messages: [original[0]] } });
    await state.loadMessages('history');
    const fresh = R.acquire('history');
    expect(fresh).not.toBe(chat);
    expect(fresh.messages).toHaveLength(1);
});
