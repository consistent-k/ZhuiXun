import { Chat } from '@ai-sdk/react';
import type { AskUserQuestionOutput, RetryNotice, WorkspaceSummary } from '@zhuixun/shared';
import {
    DefaultChatTransport,
    getToolName,
    isToolUIPart,
    lastAssistantMessageIsCompleteWithApprovalResponses,
    lastAssistantMessageIsCompleteWithToolCalls,
    type UIMessage,
    type UIMessageChunk
} from 'ai';

import { attachmentLabel } from '@/chat/attachment-label';
import {
    ASK_USER_QUESTION_TOOL,
    canAnswerQuestion,
    collectPendingInteractions,
    parseQuestionInput,
    parseQuestionOutput
} from '@/chat/interactions';
import { canReplaceReply, prepareRevision } from '@/chat/revisions';
import { SUCCESS_CODE } from '@/constant/code';
import { fetchActiveStreamsApi } from '@/services';
import type { Message } from '@/types/chat';
import { API_BASE_URL, authHeaders, desktopApprovalBridge } from '@/utils/request';

import { useAgentProgressStore } from './agentProgressStore';
import { useAppConfigStore } from './appConfigStore';
import { confirmedMessageIds, useChatStore, waitForModelSelection } from './chatStore';
import { useModelStore } from './modelStore';
import { useProjectStore } from './projectStore';
import { waitForReasoning } from './reasoningStore';
import { restoreApproval } from './restoreApproval';
import { useWorkspacePanelStore } from './workspacePanelStore';

/**
 * Chat 实例注册表：按会话 id 持有 AI SDK 的 `Chat` 实例，跨路由存活。
 *
 * 解决的根因：`useChat({ id })` 在 id 变化时会 `new Chat()` 重建实例、丢弃旧实例，
 * 导致切走的会话流不可见、切回无法接续。这里改为「每会话一个常驻实例」，由 `useChat`
 * 显式 `useAiChat({ chat })` 消费——切走的实例留在表里继续流式，切回命中同实例即实时接续。
 *
 * 同时承载「刷新可恢复」：刷新后经 `resumeActive()` 对后端仍在进行的会话触发 `resumeStream()`
 * （底层 GET 重连端点回放 SSE）。落库仍是持久化真源，本表只管运行时实例。
 */

function toUIMessages(messages: Message[] | undefined): UIMessage[] {
    return (messages ?? []).map((msg) => ({
        id: msg.id,
        role: msg.role,
        // 旧版纯文本记录没有 parts，进入 SDK 前统一补为文本 part。
        parts: msg.parts ?? [{ type: 'text', text: msg.content ?? '' }],
        // 还原 metadata（含本轮最后一步 usage），让历史会话切回后仍能展示 token 用量
        metadata: msg.metadata
    }));
}

/**
 * 一轮结束后转持久化格式（完整 parts，供历史还原工具卡片），丢弃无内容且无工具调用的消息。
 * 时间戳沿用 `previous` 里同 id 消息的值，只给本轮新消息取当前时刻——否则每轮落库都会把全部历史消息的
 * 时间刷成同一刻（后端 upsert 也会按首次落库收口，这里保证内存镜像一致）。
 */
function toStoreMessages(messages: UIMessage[], previous: Message[] | undefined): Message[] {
    const known = new Map((previous ?? []).map((m) => [m.id, m.timestamp]));
    const now = Date.now();
    return messages
        .map((msg) => {
            const text = msg.parts
                .filter((part) => part.type === 'text')
                .map((part) => part.text)
                .join('');
            // 纯附件没有 text part，不能在轮末整单写穿时把服务端已存的用户消息过滤掉。
            const content = text || attachmentLabel(msg.parts.filter((part) => part.type === 'file'));
            const hasToolParts = msg.parts.some(isToolUIPart);
            return {
                id: msg.id,
                role: msg.role === 'assistant' ? ('assistant' as const) : ('user' as const),
                content,
                parts: msg.parts,
                // 保留 metadata（含本轮最后一步 usage），落库后历史会话仍可还原用量
                metadata: msg.metadata,
                timestamp: known.get(msg.id) ?? now,
                _hasContent: content.length > 0 || hasToolParts
            };
        })
        .filter((msg) => msg._hasContent)
        .map(({ _hasContent, ...msg }) => msg);
}

interface Entry {
    chat: Chat<UIMessage>;
    unsubscribeStatus: () => void;
}

/** 空闲实例上限；超出后从最久未访问起回收（不回收当前会话与流式中的实例） */
const MAX_INSTANCES = 20;

const instances = new Map<string, Entry>();
const lru: string[] = []; // 访问顺序，末尾最新
const activeIds = new Set<string>(); // 后端 /active 报告的进行中会话（刷新恢复用）
const retryReplay = new Set<string>();
const resumedIds = new Set<string>(); // 正在恢复或等待重试的会话，不能跨轮永久去重
// SSE 回放只恢复显示，不据旧工具结果发起新一轮。重发回放完成后还需核对服务端的问答版本。
const replaying = new WeakMap<Chat<UIMessage>, 'revision' | 'normal' | 'ended'>();
let streamingSnapshot: ReadonlySet<string> = new Set();
const streamListeners = new Set<() => void>();

let initialized = false;
let notifyScheduled = false;
let resumeActivePromise: Promise<void> | null = null; // resumeActive 去重（StrictMode 双挂载）

/** 流式集合变化通知（去抖到微任务，避免在 React 渲染期同步 setState） */
function notifyStreamChange(): void {
    if (notifyScheduled) return;
    notifyScheduled = true;
    queueMicrotask(() => {
        // 并发生成时所有实例都可能被保护，结束后用户不一定再切换会话。
        // 在同一轮通知中统一回收，避免批量结束时反复扫描或触发额外通知。
        evictIdle();
        notifyScheduled = false;
        for (const cb of streamListeners) cb();
    });
}

// 事件到达时立即淘汰空闲副本，否则在列表刷新返回前切回会命中旧历史。列表版本变化也补做一次。
function invalidateBackgroundHistory(id: string) {
    const chat = instances.get(id)?.chat;
    // 保存回执可能晚于切换、重开或下一轮发送。回执到达时核对原实例和最新状态。
    const canRelease = () => {
        const state = useChatStore.getState();
        return (
            state.currentConversationId !== id &&
            !!state.messagesById[id] &&
            !state.compactingById[id] &&
            !state.rewindingIds.has(id) &&
            instances.get(id)?.chat === chat &&
            (!chat ||
                (!replaying.has(chat) &&
                    chat.status !== 'submitted' &&
                    chat.status !== 'streaming' &&
                    !chat.experimental_queuedMessages.length))
        );
    };
    if (!canRelease()) return;
    useChatStore.getState().releaseHistory(id, canRelease, () => {
        if (chat && instances.get(id)?.chat === chat) dispose(id);
    });
}

/** 首次使用时订阅会话列表：会话被删除/清空（present→absent）时释放实例并中止其流 */
function ensureInit(): void {
    if (initialized) return;
    initialized = true;
    useChatStore.subscribe((state, prev) => {
        // 手动压缩不改变 SDK 的流状态，结束时也需补做超限回收。
        if (instances.size > MAX_INSTANCES && state.compactingById !== prev.compactingById) notifyStreamChange();
        if (state.conversations === prev.conversations) return;
        const alive = new Map(state.conversations.map((c) => [c.id, c.updatedAt]));
        for (const c of prev.conversations) {
            const id = c.id;
            if (!alive.has(id)) {
                if (instances.has(id)) dispose(id);
                continue;
            }
            if (state.messagesById[id] === prev.messagesById[id] && alive.get(id)! > c.updatedAt)
                invalidateBackgroundHistory(id);
        }
    });
}

/** 每会话独立的 transport：body 绑定「自己的」会话上下文，而非全局当前会话 */
// 首字前断网或取消时，SDK 已移除旧回复，必须在写穿前恢复完整问答。
const replacing = new WeakMap<Chat<UIMessage>, UIMessage[]>();
const turnRequests = new WeakMap<Chat<UIMessage>, { id: string; stopping: boolean }>();

class TurnConflict extends Error {}

class ConversationTransport extends DefaultChatTransport<UIMessage> {
    protected override processResponseStream(stream: ReadableStream<Uint8Array<ArrayBufferLike>>) {
        // 代理或回放缓冲可能在半条回复处正常关闭字节流。SDK 会把 EOF 当成功，需检查本轮协议结束帧。
        let ended = false;
        return super.processResponseStream(stream).pipeThrough(
            new TransformStream<UIMessageChunk, UIMessageChunk>({
                transform(chunk, controller) {
                    if (chunk.type === 'finish' || chunk.type === 'abort' || chunk.type === 'error') ended = true;
                    controller.enqueue(chunk);
                },
                flush(controller) {
                    // 排在已有内容后交给 SDK 的错误处理，保留已生成文字并阻止工具自动续跑。
                    if (!ended) controller.enqueue({ type: 'error', errorText: '连接提前结束，未收到完整回复。' });
                }
            })
        );
    }
}

function buildTransport(
    convId: string,
    onRequest: (id: string, messages: UIMessage[]) => void,
    onReplayEnded: (failed: boolean) => void
): DefaultChatTransport<UIMessage> {
    return new ConversationTransport({
        api: `${API_BASE_URL}/api/chat/stream`,
        headers: authHeaders(),
        fetch: async (url, init) => {
            const response = await fetch(url, init).catch((error) => {
                // SDK 会吸收连接错误。只标记尚未收到流的失败 GET，避免重放已有部分输出的轮次。
                if (init?.method === 'GET' && !init.signal?.aborted) onReplayEnded(true);
                throw error;
            });
            // 活动查询后流可能已经结束。204 不会触发 SDK onFinish，需主动校对落库结果。
            if (init?.method === 'GET') {
                if (response.status === 204) onReplayEnded(false);
                else if (response.status >= 500) onReplayEnded(true);
            }
            // 请求未被接纳时禁止从 onFinish 再发整单 PUT，否则旧窗口会把已回滚的消息写回去。
            if (response.status === 409) {
                const detail = await response.json().catch(() => null);
                throw new TurnConflict(detail?.message || '会话已变更，请重新加载');
            }
            return response;
        },
        // SDK 重连 GET 也会求值 body，只有新发和重新生成的 POST 才能分配轮次标识。
        prepareSendMessagesRequest: async ({ body, id, messages, trigger, messageId }) => {
            if (typeof window !== 'undefined' && window.zhuixun?.approval) await restoreApproval(convId);
            await waitForModelSelection(convId);
            const chat = useChatStore.getState();
            const conv = chat.conversations.find((c) => c.id === convId);
            const models = useModelStore.getState();
            const model = conv ? conv.modelRef : models.byId[convId];
            await waitForReasoning(model || models.config?.activeModel);
            const approval = chat.approvalById[convId];
            const requestId = crypto.randomUUID();
            onRequest(requestId, messages);
            return {
                body: {
                    ...body,
                    id,
                    messages,
                    trigger,
                    messageId,
                    requestId,
                    baseMessageIds: confirmedMessageIds(chat.messagesById[convId]),
                    model,
                    sessionId: convId,
                    // 已落库会话取其项目；草稿取当前选中项目，让首轮就注入项目上下文
                    projectId: conv ? conv.projectId : (useProjectStore.getState().currentProjectId ?? undefined),
                    approvalMode: approval?.mode,
                    approvalGrant:
                        approval?.mode === 'full-access' && desktopApprovalBridge() ? approval.grant : undefined,
                    // 默认对话加载模式来自后端 app 设置（progressive 时按需加载工具、省上下文）
                    agentMode: useAppConfigStore.getState().defaultAgentMode
                }
            };
        }
    });
}

/** 标题生成慢于回答时的兜底重取延时（ms）：留给后端完成一次性标题生成并落库，再重拉列表。 */
const TITLE_FALLBACK_DELAY_MS = 1500;

/** 从一轮消息里取后端下发的 AI 会话标题（挂在 assistant 消息 metadata.title），取不到返回 undefined。 */
function extractGeneratedTitle(messages: UIMessage[]): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        const meta = messages[i]?.metadata as { title?: unknown } | undefined;
        if (meta && typeof meta.title === 'string' && meta.title.trim()) return meta.title.trim();
    }
    return undefined;
}

/** 首轮判定：整轮仅一条用户消息（自动标题只在首轮生成）。 */
function isFirstTurn(messages: UIMessage[]): boolean {
    return messages.filter((m) => m.role === 'user').length === 1;
}

// 与后端续跑校验一致，只认最后一步由用户回填的审批与回答。普通服务端工具结果不触发新的请求。
function interactionKey(messages: UIMessage[]): string | undefined {
    const latest = messages.at(-1);
    if (latest?.role !== 'assistant') return;
    const start = latest.parts.findLastIndex((part) => part.type === 'step-start');
    const calls = latest.parts
        .slice(start + 1)
        .filter(isToolUIPart)
        .filter(
            (part) =>
                part.state === 'approval-responded' ||
                (part.state === 'output-available' && getToolName(part) === ASK_USER_QUESTION_TOOL)
        )
        .map((part) => part.toolCallId);
    return calls.length ? JSON.stringify([latest.id, start, calls]) : undefined;
}

function createChat(convId: string): Chat<UIMessage> {
    let submittedInteraction: string | undefined;
    const instance = new Chat<UIMessage>({
        id: convId,
        // 用落库历史 seed（切换会话激活前路由层已 loadMessages 填充缓存）
        messages: toUIMessages(useChatStore.getState().messagesById[convId]),
        transport: buildTransport(
            convId,
            (id, messages) => {
                retryReplay.delete(convId);
                turnRequests.set(instance, { id, stopping: false });
                submittedInteraction = interactionKey(messages);
                if (!submittedInteraction && instances.get(convId)?.chat === instance)
                    useAgentProgressStore.getState().clear(convId);
            },
            (failed) => {
                if (!replaying.has(instance) || instances.get(convId)?.chat !== instance) return;
                if (failed) retryReplay.add(convId);
                else replaying.set(instance, 'ended');
            }
        ),
        // 续跑返回空步骤时 SDK 仍可能保留上一次回答，不能把它当作新的用户选择再次自动提交。
        sendAutomaticallyWhen: (opts) => {
            if (replaying.has(instance)) return false;
            const key = interactionKey(opts.messages);
            return (
                !!key &&
                key !== submittedInteraction &&
                (lastAssistantMessageIsCompleteWithApprovalResponses(opts) ||
                    lastAssistantMessageIsCompleteWithToolCalls(opts))
            );
        },
        // 后端上下文压缩期间下发的瞬态状态（data-compaction）：驱动聊天区「压缩中」指示。
        // transient part 不进消息历史，只经此回调投递。phase=start 进入压缩中，done 结束。
        // data-retry：首输出前限流/过载/断连自动重试，phase=start 展示「正在重试」，done（新流已产出）收起。
        onData: (part) => {
            // 回滚或重建后，旧实例的迟到事件不能修改同 id 的新一轮。
            if (instances.get(convId)?.chat !== instance) return;
            if (part.type === 'data-resumed-turn') {
                // 仅重连时绑定后端提供的原轮次，常规回复内容不能覆盖取消目标。
                if (replaying.has(instance) && typeof part.data === 'string' && !turnRequests.has(instance)) {
                    turnRequests.set(instance, { id: part.data, stopping: false });
                }
            } else if (part.type === 'data-agent-progress') {
                useAgentProgressStore.getState().receive(convId, part.data);
            } else if (part.type === 'data-workspace-summary') {
                useWorkspacePanelStore.getState().receive(part.data as WorkspaceSummary);
            } else if (part.type === 'data-compaction') {
                const phase = (part.data as { phase?: string } | undefined)?.phase;
                useChatStore.getState().setCompacting(convId, phase === 'start');
            } else if (part.type === 'data-retry') {
                const notice = part.data as RetryNotice | undefined;
                useChatStore.getState().setRetrying(convId, notice?.phase === 'start' ? notice : undefined);
            }
        },
        // 每段流结束（含审批暂停、出错、中断）都落库：审批暂停也要持久化，否则刷新拿不到 approval-requested 态
        onFinish: ({ messages }) => {
            turnRequests.delete(instance);
            const previous = replacing.get(instance);
            replacing.delete(instance);
            if (previous && !hasReply(messages)) {
                messages = previous;
                instance.messages = previous;
            }
            if (instances.get(convId)?.chat !== instance) return;
            const store = useChatStore.getState();
            store.setCompacting(convId, false); // 一轮结束，清除「压缩中」兜底
            store.setRetrying(convId, undefined);
            // 审批和提问只暂停当前段，续跑仍属于同一轮。
            if (!collectPendingInteractions(messages).length) useAgentProgressStore.getState().clear(convId);
            if (!store.conversations.some((c) => c.id === convId)) return; // 会话已删除，无处落库
            // 重连时会话快照可能还是编辑前的问答，回放流只负责展示，不能持久化两版拼接的结果。
            if (instance.error instanceof TurnConflict || replaying.get(instance) === 'revision') return;
            // 自动标题：后端在首轮把 AI 标题挂到 assistant 消息 metadata 下发。
            // 先更新内存标题再整体回写消息，使写穿携带新标题（后端标题锁也会拒绝旧标题覆盖，双保险）。
            const title = extractGeneratedTitle(messages);
            if (title) store.applyGeneratedTitle(convId, title);
            store.replaceMessages(convId, toStoreMessages(messages, store.messagesById[convId]), (merged) => {
                const active = instances.get(convId)?.chat;
                if (active && active.status !== 'streaming' && active.status !== 'submitted')
                    active.messages = toUIMessages(merged);
            });
            void useWorkspacePanelStore.getState().load(convId);
            // 竞态兜底：标题生成慢于回答时本轮 metadata 不带标题，首轮后延时重取列表，拉取后端已落库标题。
            if (!title && isFirstTurn(messages)) {
                setTimeout(() => void useChatStore.getState().refreshList(), TITLE_FALLBACK_DELAY_MS);
            }
        }
    });
    return instance;
}

async function stopTurn(chat: Chat<UIMessage>): Promise<'stopped' | 'unconfirmed' | undefined> {
    const turn = turnRequests.get(chat);
    if (turn?.stopping || (chat.status !== 'streaming' && chat.status !== 'submitted')) return;
    if (!turn) {
        await chat.stop();
        return 'unconfirmed';
    }
    turn.stopping = true;
    let confirmed = false;
    try {
        const response = await fetch(
            `${API_BASE_URL}/api/chat/${encodeURIComponent(chat.id)}/cancel?requestId=${encodeURIComponent(turn.id)}`,
            {
                method: 'POST',
                headers: authHeaders(),
                signal: AbortSignal.timeout(2000)
            }
        );
        confirmed = response.ok && (await response.json())?.data?.cancelled === true;
    } catch {
        // 断网或超时只能停止本地接收，不能向用户承诺服务端已停止。
    }
    // 服务端可能先结束 SSE 再返回取消结果。同一 Chat 已被新一轮复用时，旧请求绝不能停止新回复。
    if (turnRequests.get(chat) !== turn) return;
    await chat.stop();
    return confirmed ? 'stopped' : 'unconfirmed';
}

function touch(convId: string): void {
    const i = lru.indexOf(convId);
    if (i >= 0) lru.splice(i, 1);
    lru.push(convId);
}

/** 刷新后对后端仍在进行的会话触发一次 resumeStream；仅重连一次、草稿不重连 */
function maybeResume(convId: string): void {
    if (convId === 'draft' || !activeIds.has(convId) || resumedIds.has(convId)) return;
    const entry = instances.get(convId);
    if (!entry) return;
    // 网络恢复时本地可能已发起新轮次，不把自己的请求再接入一次。
    if (entry.chat.status === 'submitted' || entry.chat.status === 'streaming') {
        activeIds.delete(convId);
        return;
    }
    resumedIds.add(convId);
    // SDK 在回放结束后也会检查自动续跑；重放已有答案不等于用户再次提交。
    // 只有可重发的旧回答仍在快照中时，回放才可能跨越一次版本替换；工具续跑沿用同一消息。
    const seed = entry.chat.messages.at(-1);
    replaying.set(entry.chat, seed && canReplaceReply(seed) ? 'revision' : 'normal');
    void entry.chat
        .resumeStream()
        .then(async () => {
            // 回放完成后读取服务端已提交的整轮，包括无活动流（204）与查询之间刚好结束的请求。
            if (
                !retryReplay.has(convId) &&
                replaying.get(entry.chat) !== 'normal' &&
                instances.get(convId) === entry &&
                useChatStore.getState().conversations.some((c) => c.id === convId)
            )
                await reloadConversation(convId);
        })
        .catch(() => {
            /* 无活动流(204)或重连失败：忽略，保持落库历史 */
        })
        .finally(() => {
            // 204 或重连失败可能没有 SDK 状态变化。按实例取消保护，旧请求不能解除新实例的回放保护。
            replaying.delete(entry.chat);
            // 成功或 204 结束本次恢复，下一次 /active 可能指向同一会话的另一轮。
            if (instances.get(convId) === entry && !retryReplay.has(convId)) {
                activeIds.delete(convId);
                resumedIds.delete(convId);
            }
            if (instances.size > MAX_INSTANCES) notifyStreamChange();
        });
}

/** 超上限时从最久未访问起回收空闲实例（不动当前会话与流式中的实例） */
function evictIdle(acquiredId?: string): void {
    if (instances.size <= MAX_INSTANCES) return;
    const { currentConversationId: currentId, compactingById } = useChatStore.getState();
    for (const convId of [...lru]) {
        if (instances.size <= MAX_INSTANCES) break;
        if (convId === acquiredId || convId === currentId || compactingById[convId]) continue;
        const chat = instances.get(convId)?.chat;
        if (!chat || replaying.has(chat) || chat.experimental_queuedMessages.length) continue;
        if (chat.status === 'streaming' || chat.status === 'submitted') continue;
        dispose(convId);
        // acquire 可在 React 渲染期间执行。提交后再释放镜像，期间重新访问的会话必须保留。
        queueMicrotask(() => {
            const state = useChatStore.getState();
            if (instances.has(convId) || state.currentConversationId === convId) return;
            state.releaseHistory(convId, () => !instances.has(convId));
            useWorkspacePanelStore.getState().release(convId);
        });
    }
}

/** 取（或懒建）某会话的常驻 Chat 实例 */
function acquire(convId: string): Chat<UIMessage> {
    ensureInit();
    let entry = instances.get(convId);
    if (!entry) {
        const chat = createChat(convId);
        const unsubscribeStatus = chat['~registerStatusCallback'](notifyStreamChange);
        entry = { chat, unsubscribeStatus };
        instances.set(convId, entry);
    }
    touch(convId);
    maybeResume(convId);
    evictIdle(convId);
    return entry.chat;
}

/** 释放某会话实例：中止其流、解绑订阅、清出表 */
function dispose(convId: string): void {
    const entry = instances.get(convId);
    if (!entry) return;
    entry.unsubscribeStatus();
    void entry.chat.stop().catch(() => {
        /* 已结束/未在流式：忽略 */
    });
    instances.delete(convId);
    useAgentProgressStore.getState().clear(convId);
    // 旧实例的 onFinish 可能晚于下一次 acquire，释放时主动移除其瞬态提示。
    const store = useChatStore.getState();
    if (store.compactingById[convId]) store.setCompacting(convId, false);
    if (store.retryingById[convId]) store.setRetrying(convId, undefined);
    const i = lru.indexOf(convId);
    if (i >= 0) lru.splice(i, 1);
    activeIds.delete(convId);
    resumedIds.delete(convId);
    retryReplay.delete(convId);
    notifyStreamChange();
}

/** 当前处于生成中（submitted/streaming）的会话 id 集合 */
function getStreamingIds(): ReadonlySet<string> {
    const ids = new Set<string>();
    for (const [convId, entry] of instances) {
        const status = entry.chat.status;
        if (status === 'streaming' || status === 'submitted') ids.add(convId);
    }
    // React 在渲染与订阅之间会复查快照。成员不变时复用引用，避免同一轮从提交到流式时重复渲染。
    if (ids.size === streamingSnapshot.size && [...ids].every((id) => streamingSnapshot.has(id)))
        return streamingSnapshot;
    streamingSnapshot = ids;
    return ids;
}

function subscribe(cb: () => void): () => void {
    streamListeners.add(cb);
    return () => {
        streamListeners.delete(cb);
    };
}

/** 刷新后调用：拉取后端进行中的会话，备好历史后重连其流（best-effort） */
async function resumeActive(): Promise<void> {
    // 去重：React StrictMode 会让挂载 effect 跑两次（hydrate 是共享 promise，但两次 .then
    // 各自触发一次 resumeActive），用共享 promise 保证 /api/chat/active 只拉一次
    // 即使此时服务端已结束，也需让失败项重试 GET，以 204 走历史同步。成功项不重复恢复。
    for (const id of retryReplay) {
        const chat = instances.get(id)?.chat;
        if (!chat || replaying.has(chat)) continue;
        retryReplay.delete(id);
        resumedIds.delete(id);
        maybeResume(id);
    }
    if (resumeActivePromise) return resumeActivePromise;
    resumeActivePromise = (async () => {
        ensureInit();
        try {
            const res = await fetchActiveStreamsApi();
            if (res.code !== SUCCESS_CODE || !Array.isArray(res.data?.ids)) {
                return;
            }
            for (const id of res.data.ids) {
                activeIds.add(id);
                // 先备好落库历史（含本轮 user 气泡）再重连，避免只显示 assistant
                // 单条历史失败不创建空实例，也不阻断其余会话恢复。用户重试成功后由 acquire 续接。
                if ((await useChatStore.getState().loadMessages(id)) === null) continue;
                acquire(id); // acquire 内部 maybeResume 会据 activeIds 触发重连
            }
        } catch {
            // 首次断网不应永久缓存失败，回到前台或恢复网络后可重新请求。
        }
    })().finally(() => {
        resumeActivePromise = null;
    });
    return resumeActivePromise;
}

/**
 * 渠道消息实时到达时，重载某会话并刷新其打开中的 Chat 视图。
 * 强制从后端重拉消息（含新到的 IM 用户消息与 AI 回复），并覆盖已存在实例的 messages，
 * 让正打开该会话的桌面端无需刷新即可看到更新。本地正在流式的会话不打断。
 */
async function reloadConversation(convId: string): Promise<void> {
    // 等待 HTTP 时可能已开始新一轮，或首读完成后挂载了实例。写入前重新检查。
    const idle = () => {
        const status = instances.get(convId)?.chat.status;
        return status !== 'streaming' && status !== 'submitted';
    };
    if (!idle()) return;
    const fresh = await useChatStore.getState().reloadMessages(convId, idle);
    const entry = instances.get(convId);
    if (entry && fresh && idle() && useChatStore.getState().messagesById[convId] === fresh)
        entry.chat.messages = toUIMessages(fresh);
}

/** 整组结果直接回填 SDK；持久化沿用会话链路，不把回填完成当成保存确认。 */
async function answerQuestion(convId: string, toolCallId: string, output: AskUserQuestionOutput): Promise<void> {
    const chat = instances.get(convId)?.chat;
    if (!chat || !canAnswerQuestion(chat.status)) throw new Error('请等待本轮结束后再回答');
    // 工具调用 ID 可能跨轮复用；必须用当前轮待回答项校验，不能取历史中的第一个同名调用。
    const pending = collectPendingInteractions(chat.messages).find(
        (item) => item.kind === 'question' && item.toolCallId === toolCallId
    );
    const part = pending?.part;
    const input = part && 'input' in part ? parseQuestionInput(part.input) : null;
    const answer = input ? parseQuestionOutput(input, output) : null;
    if (!pending || !answer) throw new Error('该问题当前不可回答或答案不完整');
    // 只有确实可回答且通过校验的交互才解除断流错误，续跑仍由后端核对待处理快照。
    if (submittingQuestions.has(pending.part)) throw new Error('正在提交回答');
    submittingQuestions.add(pending.part);
    try {
        if (chat.status === 'error') chat.clearError();
        // SDK addToolOutput 以全历史首个 toolCallId 定位且会批量改写同 ID 的 part。
        // 遇到复用时只替换已验证的当前对象，沿用 SDK 的最后一步完整性条件再续跑。
        const reused = chat.messages.some((message) =>
            message.parts.some((item) => item !== pending.part && isToolUIPart(item) && item.toolCallId === toolCallId)
        );
        if (!reused) {
            await chat.addToolOutput({ tool: 'askUserQuestion', toolCallId, output: answer });
            return;
        }
        chat.messages = chat.messages.map((message) =>
            message.id !== pending.messageId
                ? message
                : {
                      ...message,
                      parts: message.parts.map((item) =>
                          item === pending.part && item.state === 'input-available'
                              ? { ...item, state: 'output-available' as const, output: answer }
                              : item
                      )
                  }
        );
        const opts = { messages: chat.messages };
        if (
            !collectPendingInteractions(opts.messages).length &&
            (lastAssistantMessageIsCompleteWithToolCalls(opts) ||
                lastAssistantMessageIsCompleteWithApprovalResponses(opts))
        )
            await chat.sendMessage();
    } finally {
        submittingQuestions.delete(pending.part);
    }
}

// SDK 按队列异步更新消息。在首次更新生效前同步占用审批项，避免双击重复写入记住规则。
const submittingQuestions = new WeakSet<object>();
const submittingApprovals = new WeakSet<object>();

async function respondApproval(convId: string, id: string, approved: boolean): Promise<boolean> {
    const chat = instances.get(convId)?.chat;
    if (!chat || useChatStore.getState().currentConversationId !== convId) return false;
    const pending = collectPendingInteractions(chat.messages).find(
        (item) => item.kind === 'approval' && item.approvalId === id
    );
    if (!pending || submittingApprovals.has(pending.part)) return false;
    submittingApprovals.add(pending.part);
    try {
        await chat.addToolApprovalResponse({ id, approved });
        return chat.messages.some(
            (message) =>
                message.id === pending.messageId &&
                message.parts.some(
                    (part) =>
                        isToolUIPart(part) &&
                        part.state === 'approval-responded' &&
                        part.approval.id === id &&
                        part.approval.approved === approved
                )
        );
    } finally {
        submittingApprovals.delete(pending.part);
    }
}

function hasReply(messages: UIMessage[]) {
    const last = messages.at(-1);
    return (
        last?.role === 'assistant' &&
        last.parts.some((p) => isToolUIPart(p) || p.type === 'file' || (p.type === 'text' && p.text.trim()))
    );
}

async function replaceReply(chat: Chat<UIMessage>, expectedId: string, edited?: string) {
    if (
        replacing.has(chat) ||
        chat.status === 'submitted' ||
        chat.status === 'streaming' ||
        collectPendingInteractions(chat.messages).length
    )
        return false;
    const previous = chat.messages;
    const request = prepareRevision(previous, expectedId, edited);
    if (!request) return false;
    replacing.set(chat, previous);
    try {
        chat.clearError();
        await chat.sendMessage(
            { messageId: request.id, parts: request.parts, metadata: request.metadata },
            { body: { expectedReplyId: expectedId } }
        );
        return chat.messages.at(-1)?.id !== expectedId && hasReply(chat.messages);
    } finally {
        // 请求尚未建立时 SDK 不一定触发 onFinish。
        if (replacing.get(chat) === previous) {
            replacing.delete(chat);
            if (!hasReply(chat.messages)) chat.messages = previous;
        }
    }
}

async function retryReply(chat: Chat<UIMessage>) {
    if (chat.status === 'streaming' || chat.status === 'submitted') return;
    // regenerate 会移除整条助手消息。交互续跑失败时需原样重交最后一步的选择，由后端校验待处理快照。
    if (collectPendingInteractions(chat.messages).length) return;
    const continuing = interactionKey(chat.messages);
    const last = chat.messages.at(-1);
    chat.clearError();
    if (continuing) await chat.sendMessage();
    else if (last && chat.messages.at(-2)?.role === 'user' && canReplaceReply(last)) await replaceReply(chat, last.id);
    // 含有工具或附件的回复不可删除重跑。与「继续」保持一致，保留工具执行和审批历史。
    else if (hasReply(chat.messages)) await chat.sendMessage({ text: '继续完成上一个任务' });
    else await chat.regenerate();
}

export const chatRegistry = {
    answerQuestion,
    respondApproval,
    retryReply,
    replaceReply,
    stopTurn,
    acquire,
    dispose,
    getStreamingIds,
    subscribe,
    resumeActive,
    invalidateBackgroundHistory,
    reloadConversation
};
