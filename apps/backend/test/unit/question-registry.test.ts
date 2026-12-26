import { fileURLToPath } from 'node:url';

import type { AskUserQuestionInput, AskUserQuestionOutput } from '@zhuixun/shared';
import type { AbstractChat, UIMessage } from 'ai';
import { build } from 'esbuild';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { QuestionDraft } from '../../../desktop/src/chat/interactions';
import type { Message } from '../../../desktop/src/types/chat';

// 只声明动态导入边界，避免后端 tsconfig 解析 desktop store 内部的 @ 别名。
interface Registry {
    acquire(id: string): AbstractChat<UIMessage>;
    dispose(id: string): void;
    answerQuestion(id: string, callId: string, value: AskUserQuestionOutput): Promise<void>;
    resumeActive(): Promise<void>;
    respondApproval(id: string, approvalId: string, approved: boolean): Promise<boolean>;
    retryReply(chat: AbstractChat<UIMessage>): Promise<void>;
    stopTurn(chat: AbstractChat<UIMessage>): Promise<'stopped' | 'unconfirmed' | undefined>;
}
interface TestState {
    conversations: Array<{ id: string; title: string; createdAt: number; updatedAt: number }>;
    messagesById: Record<string, Message[]>;
    currentConversationId: string | null;
    questionDraftsByConversation: Record<string, Record<string, QuestionDraft>>;
    setQuestionDraft(id: string, key: string, draft: QuestionDraft): void;
    pruneQuestionState(id: string, messages: Message[]): void;
    setCurrentConversation(id: string): void;
    deleteConversation(id: string): Promise<boolean>;
    clearAll(): Promise<boolean>;
}
interface Store {
    setState(value: Partial<TestState>): void;
    getState(): TestState;
}
const desktopSrc = fileURLToPath(new URL('../../../desktop/src/', import.meta.url));
const input: AskUserQuestionInput = {
    questions: [
        {
            question: '选择方案',
            header: '方案',
            options: [
                { label: '甲', description: '方案甲' },
                { label: '乙', description: '方案乙' }
            ]
        }
    ]
};
const output: AskUserQuestionOutput = {
    answers: [{ questionIndex: 0, question: '选择方案', selectedOptions: ['甲'] }]
};
const key = JSON.stringify(['question-message', 'question-call']);

function messages(): Message[] {
    return [
        {
            id: 'question-message',
            role: 'assistant',
            content: '',
            timestamp: 1,
            parts: [
                { type: 'step-start' },
                { type: 'tool-askUserQuestion', toolCallId: 'question-call', state: 'input-available', input },
                { type: 'tool-askUserQuestion', toolCallId: 'second-call', state: 'input-available', input }
            ]
        }
    ];
}

function sse(chunks: unknown[]) {
    return new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' }
    });
}

const cleanup: Array<() => void> = [];
afterEach(() => {
    cleanup.splice(0).forEach((dispose) => dispose());
    vi.unstubAllGlobals();
});

async function harness(seed = messages()) {
    const services = {
        fetchConversationApi: vi.fn(async () => ({ code: 0, data: { messages: structuredClone(seed) } })),
        fetchActiveStreamsApi: vi.fn(async () => ({ code: 0, data: { ids: [] as string[] } })),
        fetchConversationsApi: vi.fn(async () => ({ code: 0, data: [] })),
        saveConversationApi: vi.fn(async () => ({ code: 0 })),
        deleteConversationApi: vi.fn(async () => ({ code: 0 })),
        clearConversationsApi: vi.fn(async () => ({ code: 0 })),
        moveConversationApi: vi.fn(async () => ({ code: 0 })),
        renameConversationApi: vi.fn(async () => ({ code: 0 })),
        setConversationModelApi: vi.fn(async () => ({ code: 0 })),
        setConversationPersonaApi: vi.fn(async () => ({ code: 0 }))
    };
    const globalKey = `__questionRegistryTest${crypto.randomUUID()}`;
    Object.assign(globalThis, { [globalKey]: services });
    cleanup.push(() => Reflect.deleteProperty(globalThis, globalKey));
    const bundled = await build({
        stdin: {
            contents: `export { chatRegistry } from './stores/chatRegistry'; export { useChatStore } from './stores/chatStore';`,
            resolveDir: desktopSrc,
            loader: 'ts'
        },
        bundle: true,
        write: false,
        platform: 'node',
        format: 'esm',
        alias: { '@': desktopSrc },
        plugins: [
            {
                name: 'isolated-services',
                setup(builder) {
                    builder.onResolve(
                        {
                            filter: /^(?:@\/services|@\/utils\/request|\.\/appConfigStore|\.\/projectStore|\.\/workspacePanelStore)$/
                        },
                        (args) => ({ path: args.path, namespace: 'question-test' })
                    );
                    builder.onLoad({ filter: /.*/, namespace: 'question-test' }, (args) => ({
                        contents:
                            args.path === '@/services'
                                ? `const services = globalThis[${JSON.stringify(globalKey)}];\n` +
                                  Object.keys(services)
                                      .map((name) => `export const ${name} = (...args) => services.${name}(...args);`)
                                      .join('\n')
                                : args.path === './workspacePanelStore'
                                  ? `export const useWorkspacePanelStore = { getState: () => ({ receive: () => {}, forget: () => {}, forgetAll: () => {}, release: () => {}, load: async () => {} }) };`
                                  : args.path === '@/utils/request'
                                    ? `export const API_BASE_URL = 'http://question-test.invalid'; export const authHeaders = () => ({}); export const desktopApprovalBridge = () => undefined;`
                                    : args.path === './appConfigStore'
                                      ? `export const useAppConfigStore = {getState: () => ({defaultAgentMode: 'routed'})};`
                                      : `export const useProjectStore = {getState: () => ({currentProjectId: null})};`,
                        loader: 'js'
                    }));
                }
            }
        ]
    });
    // SDK、Zustand 和 registry 均使用真实实现，只隔离 HTTP 边界及无关配置。
    const url = `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0]!.text).toString('base64')}`;
    const { chatRegistry: registry, useChatStore: store } = (await import(/* @vite-ignore */ url)) as {
        chatRegistry: Registry;
        useChatStore: Store;
    };
    store.setState({
        conversations: ['a', 'b'].map((id) => ({ id, title: id, createdAt: 1, updatedAt: 1 })),
        messagesById: { a: structuredClone(seed), b: structuredClone(seed) },
        currentConversationId: 'a'
    });
    const fetchFake = vi.fn<typeof fetch>(async () => {
        throw new Error('本用例不应发送 HTTP 请求');
    });
    vi.stubGlobal('fetch', fetchFake);
    cleanup.push(() => ['a', 'b'].forEach((id) => registry.dispose(id)));
    return { registry, store, services, fetchFake };
}

describe('真实 question registry/store 流程', () => {
    it('切到另一会话后仍只回填绑定会话，未答并行题阻止自动 POST', async () => {
        const h = await harness();
        const bound = h.registry.acquire('a');
        const other = h.registry.acquire('b');
        h.store.getState().setCurrentConversation('b');

        await h.registry.answerQuestion('a', 'question-call', output);

        expect(bound.messages[0]!.parts[1]).toMatchObject({ state: 'output-available', output });
        expect(bound.messages[0]!.parts[2]).toHaveProperty('state', 'input-available');
        expect(other.messages[0]!.parts[1]).toHaveProperty('state', 'input-available');
        expect(h.fetchFake).not.toHaveBeenCalled();
    });

    it('重复回答、已过轮次和已删除会话不能再次回填', async () => {
        const h = await harness();
        const chat = h.registry.acquire('a');
        const addToolOutput = vi.spyOn(chat, 'addToolOutput');
        await h.registry.answerQuestion('a', 'question-call', output);
        await expect(h.registry.answerQuestion('a', 'question-call', output)).rejects.toThrow();

        chat.messages = [...chat.messages, { id: 'new-user', role: 'user', parts: [{ type: 'text', text: '下一轮' }] }];
        await expect(h.registry.answerQuestion('a', 'second-call', output)).rejects.toThrow();
        await h.store.getState().deleteConversation('a');
        await expect(h.registry.answerQuestion('a', 'second-call', output)).rejects.toThrow();

        expect(addToolOutput).toHaveBeenCalledTimes(1);
        expect(h.fetchFake).not.toHaveBeenCalled();
    });

    it('答案不完整或调用输入已失效时不回填 SDK', async () => {
        const h = await harness();
        const chat = h.registry.acquire('a');
        const addToolOutput = vi.spyOn(chat, 'addToolOutput');
        await expect(h.registry.answerQuestion('a', 'question-call', { answers: [] })).rejects.toThrow();
        chat.messages = [
            {
                id: 'question-message',
                role: 'assistant',
                parts: [
                    {
                        type: 'tool-askUserQuestion',
                        toolCallId: 'question-call',
                        state: 'input-available',
                        input: { question: '旧版问题', options: ['甲', '乙'] }
                    }
                ]
            }
        ];
        await expect(h.registry.answerQuestion('a', 'question-call', output)).rejects.toThrow();
        expect(addToolOutput).not.toHaveBeenCalled();
        expect(h.fetchFake).not.toHaveBeenCalled();
    });

    it('草稿按会话保留，调用移除、删除会话及清空时各自清理', async () => {
        const h = await harness();
        const draft: QuestionDraft = {
            inputFingerprint: 'fingerprint',
            currentQuestion: 0,
            values: { answers: [{ selectedOptionIndexes: [], otherSelected: true, customText: '草稿' }] }
        };
        const removedKey = JSON.stringify(['question-message', 'removed-call']);
        h.store.getState().setQuestionDraft('a', key, draft);
        h.store.getState().setQuestionDraft('a', removedKey, draft);
        h.store.getState().setQuestionDraft('b', key, { ...draft, currentQuestion: 0 });
        h.registry.acquire('a');
        h.store.getState().setCurrentConversation('b');
        h.registry.dispose('a');
        expect(h.store.getState().questionDraftsByConversation.a?.[key]).toEqual(draft);

        h.store.getState().pruneQuestionState('a', messages());
        expect(h.store.getState().questionDraftsByConversation.a).toEqual({ [key]: draft });
        await h.store.getState().deleteConversation('a');
        expect(h.store.getState().questionDraftsByConversation.a).toBeUndefined();
        expect(h.store.getState().questionDraftsByConversation.b?.[key]).toEqual(draft);
        await h.store.getState().clearAll();
        expect(h.store.getState().questionDraftsByConversation).toEqual({});
    });

    it('删除和清空失败时保留原会话、消息与答题草稿', async () => {
        const h = await harness();
        const draft: QuestionDraft = {
            inputFingerprint: 'keep',
            currentQuestion: 0,
            values: { answers: [{ selectedOptionIndexes: [0], otherSelected: false, customText: '' }] }
        };
        h.store.getState().setQuestionDraft('a', key, draft);
        const before = h.store.getState();
        h.services.deleteConversationApi.mockResolvedValue({ code: 500 });
        expect(await h.store.getState().deleteConversation('a')).toBe(false);
        h.services.clearConversationsApi.mockResolvedValue({ code: 500 });
        expect(await h.store.getState().clearAll()).toBe(false);
        expect(h.store.getState().conversations).toEqual(before.conversations);
        expect(h.store.getState().messagesById).toEqual(before.messagesById);
        expect(h.store.getState().questionDraftsByConversation.a?.[key]).toEqual(draft);
        expect(h.store.getState().currentConversationId).toBe('a');
    });

    it('SSE replay 收到完整答案只恢复显示，不自动 POST 续跑', async () => {
        const seed = messages();
        seed[0]!.parts.pop();
        const h = await harness(seed);
        h.services.fetchActiveStreamsApi.mockResolvedValue({ code: 0, data: { ids: ['a'] } });
        h.fetchFake.mockImplementation(async (_url, init) => {
            expect(init?.method).toBe('GET');
            return sse([
                { type: 'start', messageId: 'question-message' },
                { type: 'start-step' },
                { type: 'tool-input-available', toolCallId: 'question-call', toolName: 'askUserQuestion', input },
                { type: 'tool-output-available', toolCallId: 'question-call', output },
                { type: 'finish-step' },
                { type: 'finish' }
            ]);
        });

        await h.registry.resumeActive();
        const chat = h.registry.acquire('a');
        await vi.waitFor(() => {
            expect(chat.messages[0]!.parts[1]).toMatchObject({ state: 'output-available', output });
            expect(chat.status).toBe('ready');
        });
        expect(h.fetchFake).toHaveBeenCalledTimes(1);
        expect(String(h.fetchFake.mock.calls[0]![0])).toBe('http://question-test.invalid/api/chat/stream/a/stream');
        expect(chat.error).toBeUndefined();
        // seed 已在 store 中，无需额外 GET 协调答案。
        expect(h.services.fetchConversationApi).not.toHaveBeenCalled();
    });
});

function pendingResponse() {
    let resolve!: (response: Response) => void;
    const promise = new Promise<Response>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

describe('流式会话停止', () => {
    it('重复停止只发一次取消，旧轮次的延迟响应不能停止新回复', async () => {
        const h = await harness([]);
        const chat = h.registry.acquire('a');
        const first = pendingResponse();
        const cancel = pendingResponse();
        const second = pendingResponse();
        h.fetchFake
            .mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(cancel.promise)
            .mockReturnValueOnce(second.promise);
        const sending = chat.sendMessage({ text: '第一轮' });
        await vi.waitFor(() => expect(h.fetchFake).toHaveBeenCalledTimes(1));
        const request = JSON.parse(String(h.fetchFake.mock.calls[0]![1]?.body));
        const stopping = h.registry.stopTurn(chat);
        await h.registry.stopTurn(chat);
        expect(h.fetchFake).toHaveBeenCalledTimes(2);
        expect(String(h.fetchFake.mock.calls[1]![0])).toContain('/api/chat/a/cancel?requestId=' + request.requestId);
        first.resolve(sse([{ type: 'abort' }]));
        await sending;
        const next = chat.sendMessage({ text: '第二轮' });
        await vi.waitFor(() => expect(h.fetchFake).toHaveBeenCalledTimes(3));
        const stop = vi.spyOn(chat, 'stop');
        cancel.resolve(Response.json({ code: 0, data: { cancelled: true } }));
        await stopping;
        expect(stop).not.toHaveBeenCalled();
        second.resolve(
            sse([
                { type: 'start', messageId: 'second' },
                { type: 'text-start', id: 't' },
                { type: 'text-delta', id: 't', delta: '完成' },
                { type: 'text-end', id: 't' },
                { type: 'finish' }
            ])
        );
        await next;
        expect(chat.messages.at(-1)?.parts).toContainEqual(expect.objectContaining({ text: '完成' }));
    });

    it('取消接口离线时仍终止本地读取，并报告后台未确认', async () => {
        const h = await harness([]);
        const chat = h.registry.acquire('a');
        h.fetchFake
            .mockImplementationOnce(
                (_url, init) =>
                    new Promise<Response>((_resolve, reject) => {
                        init?.signal?.addEventListener('abort', () => reject(new DOMException('停止', 'AbortError')));
                    })
            )
            .mockRejectedValueOnce(new TypeError('offline'));
        const sending = chat.sendMessage({ text: '测试' });
        await vi.waitFor(() => expect(h.fetchFake).toHaveBeenCalledTimes(1));
        await expect(h.registry.stopTurn(chat)).resolves.toBe('unconfirmed');
        await sending;
        expect(chat.status).toBe('ready');
    });
});

it('刷新后停止命中重连帧的原轮次，瞬态标识不写入消息', async () => {
    const h = await harness([]);
    const requestId = crypto.randomUUID();
    h.services.fetchActiveStreamsApi.mockResolvedValue({ code: 0, data: { ids: ['a'] } });
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
        start(c) {
            controller = c;
            for (const part of [
                { type: 'data-resumed-turn', data: requestId, transient: true },
                { type: 'start', messageId: 'resumed' },
                { type: 'text-start', id: 't' },
                { type: 'text-delta', id: 't', delta: '已有文字' }
            ])
                c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(part)}\n\n`));
        }
    });
    h.fetchFake
        .mockResolvedValueOnce(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
        .mockImplementationOnce(async () => {
            controller.enqueue(new TextEncoder().encode('data: {"type":"abort"}\n\ndata: [DONE]\n\n'));
            controller.close();
            return Response.json({ code: 0, data: { cancelled: true } });
        });
    await h.registry.resumeActive();
    const chat = h.registry.acquire('a');
    await vi.waitFor(() => expect(JSON.stringify(chat.messages)).toContain('已有文字'));
    await h.registry.stopTurn(chat);
    await vi.waitFor(() => expect(chat.status).toBe('ready'));
    expect(h.fetchFake.mock.calls[0]?.[1]?.method).toBe('GET');
    expect(String(h.fetchFake.mock.calls[1]?.[0])).toContain('/api/chat/a/cancel?requestId=' + requestId);
    expect(JSON.stringify(chat.messages)).not.toContain(requestId);
    expect(JSON.stringify(h.store.getState().messagesById.a)).not.toContain(requestId);
});

it.each([false, true])('缺少结束帧时提示失败，保留已接收内容并允许重新生成，有正文 %s', async (partial) => {
    const h = await harness([]);
    const chat = h.registry.acquire('a');
    const frames = [
        { type: 'start', messageId: 'reply' },
        { type: 'text-start', id: 't' },
        { type: 'text-delta', id: 't', delta: '部分正文' }
    ];
    h.fetchFake
        .mockResolvedValueOnce(sse(partial ? frames : []))
        .mockResolvedValueOnce(
            sse([
                ...frames,
                { type: 'text-delta', id: 't', delta: '补全' },
                { type: 'text-end', id: 't' },
                { type: 'finish' }
            ])
        );
    await chat.sendMessage({ text: '问题' });
    expect(chat.status).toBe('error');
    expect(chat.error?.message).toContain('连接提前结束');
    if (partial) expect(JSON.stringify(chat.messages)).toContain('部分正文');
    expect(h.fetchFake).toHaveBeenCalledTimes(1);
    chat.clearError();
    await chat.regenerate();
    expect(chat.status).toBe('ready');
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(JSON.stringify(chat.messages)).toContain('部分正文补全');
});

describe('审批和提问续跑', () => {
    it('审批仅允许当前会话，连击只采纳一次，失败后重交批准和拒绝', async () => {
        const seed = messages();
        seed[0]!.parts = [
            { type: 'step-start' },
            ...['one', 'two'].map((id) => ({
                type: 'tool-Bash' as const,
                toolCallId: id,
                state: 'approval-requested' as const,
                input: { command: 'echo sample' },
                approval: { id }
            }))
        ];
        const h = await harness(seed);
        const chat = h.registry.acquire('a');
        h.registry.acquire('b');
        const decide = h.registry.respondApproval;
        expect(await decide('b', 'one', true)).toBe(false);
        expect(await Promise.all([decide('a', 'one', true), decide('a', 'one', false)])).toEqual([true, false]);
        expect(await decide('a', 'one', false)).toBe(false);
        expect(h.fetchFake).not.toHaveBeenCalled();
        h.fetchFake
            .mockRejectedValueOnce(new TypeError('offline'))
            .mockResolvedValueOnce(
                sse([
                    { type: 'tool-output-available', toolCallId: 'one', output: 'ok' },
                    { type: 'tool-output-denied', toolCallId: 'two' },
                    { type: 'finish' }
                ])
            );
        expect(await decide('a', 'two', false)).toBe(true);
        await vi.waitFor(() => expect(chat.status).toBe('error'));
        await h.registry.retryReply(chat);
        expect(chat.status).toBe('ready');
        expect(h.fetchFake).toHaveBeenCalledTimes(2);
        for (const [, init] of h.fetchFake.mock.calls) {
            const body = JSON.parse(String(init?.body));
            expect(body.sessionId).toBe('a');
            expect(body.messages.at(-1).parts.slice(1)).toMatchObject([
                { approval: { id: 'one', approved: true } },
                { approval: { id: 'two', approved: false } }
            ]);
        }
    });

    it('问答续跑失败后的重试保留整组结果', async () => {
        const seed = messages();
        seed[0]!.parts.pop();
        const h = await harness(seed);
        const chat = h.registry.acquire('a');
        h.fetchFake
            .mockRejectedValueOnce(new TypeError('offline'))
            .mockResolvedValueOnce(sse([{ type: 'start-step' }, { type: 'finish' }]));
        await h.registry.answerQuestion('a', 'question-call', output);
        await vi.waitFor(() => expect(chat.status).toBe('error'));
        await h.registry.retryReply(chat);
        expect(chat.status).toBe('ready');
        expect(h.fetchFake).toHaveBeenCalledTimes(2);
        const body = JSON.parse(String(h.fetchFake.mock.calls[1]![1]?.body));
        expect(body.messages.at(-1).parts.at(-1)).toMatchObject({ state: 'output-available', output });
    });
});
