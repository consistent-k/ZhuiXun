import type { ApprovalMode, RetryNotice } from '@zhuixun/shared';
import { create } from 'zustand';

import { collectPendingInteractions, type QuestionDraft } from '@/chat/interactions';
import { SUCCESS_CODE } from '@/constant/code';
import {
    clearConversationsApi,
    deleteConversationApi,
    fetchConversationApi,
    fetchConversationsApi,
    moveConversationApi,
    renameConversationApi,
    saveConversationApi,
    setConversationPersonaApi,
    setConversationModelApi,
    type ConversationMeta
} from '@/services';
import type { Message } from '@/types/chat';

import { hasComposerDraft, useComposerDraftStore } from './composerDraftStore';
import { useInlineEditStore } from './inlineEditStore';
import { useModelStore } from './modelStore';
import { useWorkspacePanelStore } from './workspacePanelStore';

/** 新建/写入会话时的入参（含消息，用于乐观更新内存 + 写穿后端） */
interface ConversationInput {
    id: string;
    title: string;
    projectId?: string;
    personaId?: string;
    createdAt: number;
    updatedAt: number;
    messages: Message[];
}

type ApprovalSelection = { mode: Exclude<ApprovalMode, 'full-access'> } | { mode: 'full-access'; grant: string };

type Attention = 'waiting' | 'failed' | 'stopped';

function cacheMessages(state: ChatState, id: string, messages: Message[]) {
    // 侧栏只需轻量提示，不能为了保留待审批标记而常驻整段历史。
    const attentionById = new Map(state.attentionById);
    const last = messages.at(-1);
    if (collectPendingInteractions(messages).length) attentionById.set(id, 'waiting');
    else if (
        last?.role === 'assistant' &&
        last.metadata &&
        typeof last.metadata === 'object' &&
        'stopReason' in last.metadata
    )
        attentionById.set(id, last.metadata.stopReason === 'error' ? 'failed' : 'stopped');
    else attentionById.delete(id);
    return { attentionById, messagesById: { ...state.messagesById, [id]: messages } };
}

// 只回收服务端已确认的那一版消息。迟到的保存成功不能让更新的本地版本被误删。
const confirmed = new WeakSet<Message[]>();
// 连续快速写入时只使用已确认的历史作为基线，不能假定上一次在途保存已经落盘。
const pendingBases = new WeakMap<Message[], string[]>();
// 流式请求和整单保存必须使用同一份已确认的历史，未成功写入的本地消息不能充当服务端基线。
export function confirmedMessageIds(messages?: Message[]): string[] {
    if (!messages) return [];
    return confirmed.has(messages) ? messages.map((m) => m.id) : (pendingBases.get(messages) ?? []);
}

// 同一会话的建档和轮末写穿可能同时在途，删除前必须等两者都结束。
const saving = new Map<string, Set<Promise<void>>>();
function confirmSave(
    id: string,
    messages: Message[],
    request: ReturnType<typeof saveConversationApi>,
    onMerged?: (messages: Message[]) => void
) {
    const writes = saving.get(id) ?? new Set<Promise<void>>();
    saving.set(id, writes);
    const write = request
        .then(
            (result) => {
                if (result.code !== SUCCESS_CODE || result.data?.id !== id) return;
                const merged = result.data.mergedMessages;
                if (!merged) {
                    confirmed.add(messages);
                    pendingBases.delete(messages);
                    return;
                }
                // 迟到的合并结果不能覆盖新一轮、其他刷新或已删除的会话。
                if (useChatStore.getState().messagesById[id] !== messages) return;
                confirmed.add(merged);
                useChatStore.setState((state) => cacheMessages(state, id, merged));
                useChatStore.getState().pruneQuestionState(id, merged);
                onMerged?.(merged);
            },
            () => {
                /* 未确认写入，保留本地副本 */
            }
        )
        .finally(() => {
            writes.delete(write);
            if (!writes.size) saving.delete(id);
        });
    writes.add(write);
}

async function finishSaves(id?: string) {
    // 等待期间若另一轮刚好写入，下一次检查也要覆盖这次保存。
    while (id === undefined ? saving.size : saving.has(id)) {
        const writes = id === undefined ? [...saving.values()].flatMap((group) => [...group]) : [...saving.get(id)!];
        await Promise.all(writes);
    }
}

interface ChatState {
    removal: { id?: string } | null;
    rewindingIds: ReadonlySet<string>;
    attentionById: ReadonlyMap<string, Attention>;
    approvalById: Record<string, ApprovalSelection | undefined>;
    setApproval: (id: string, selection: ApprovalSelection) => void;
    /** 会话列表元信息（不含 messages），启动时从后端 hydrate */
    conversations: ConversationMeta[];
    /** 按需拉取的单会话消息缓存 */
    messagesById: Record<string, Message[]>;
    /** 表单草稿仅驻留内存；会话切换及 Chat LRU 回收均不清理。 */
    questionDraftsByConversation: Record<string, Record<string, QuestionDraft>>;
    /** 当前会话 id，运行时态、由 URL 驱动，不持久化 */
    currentConversationId: string | null;
    /** 列表是否已从后端加载完成（作为路由重定向的门闩，防止未就绪时误判） */
    listLoaded: boolean;
    /** 首次成功前不可把未知会话当成空草稿。后续刷新失败仍保留可用列表。 */
    listStatus: 'loading' | 'ready' | 'error' | 'retrying';
    /** 各会话是否正在进行上下文自动压缩（运行时态，瞬态；用于聊天区展示「压缩中」） */
    compactingById: Record<string, boolean>;
    /** 各会话首输出前的自动重试状态（运行时态，瞬态；用于聊天区展示「正在重试」） */
    retryingById: Record<string, RetryNotice | undefined>;
    /** 草稿会话的风格选择；只在首条消息落库前使用 */
    draftPersonaById: Record<string, string | undefined>;
}

/** 不将草稿或附件写入持久存储。退出、刷新时检查全部会话，避免遗漏切走的编辑。 */
export function hasUnsavedChatWork(): boolean {
    const state = useChatStore.getState();
    if (
        saving.size ||
        metadataWrites.size ||
        state.removal ||
        state.rewindingIds.size ||
        Object.values(state.compactingById).some(Boolean)
    )
        return true;
    if (Object.values(state.messagesById).some((messages) => messages.length > 0 && !confirmed.has(messages)))
        return true;
    if (useInlineEditStore.getState().edits.some((edit) => edit.original !== edit.text)) return true;
    if (Object.values(useComposerDraftStore.getState().drafts).some(hasComposerDraft)) return true;
    return Object.values(state.questionDraftsByConversation).some((drafts) =>
        Object.values(drafts).some((draft) =>
            draft.values.answers.some(
                (answer) => answer?.selectedOptionIndexes?.length || answer?.otherSelected || answer?.customText?.trim()
            )
        )
    );
}

interface ChatActions {
    setRewinding: (id: string, active: boolean) => void;
    invalidateRewoundHistory: (meta: ConversationMeta) => void;
    releaseHistory: (id: string, canRelease?: () => boolean) => void;
    setQuestionDraft: (convId: string, key: string, draft: QuestionDraft) => void;
    clearQuestionDraft: (convId: string, key: string) => void;
    /** 回滚、重生成或恢复后清除已被移除的调用，避免草稿附着到新问题。 */
    pruneQuestionState: (convId: string, messages: Message[]) => void;
    /** 启动时从后端加载会话列表，幂等 */
    hydrate: () => Promise<void>;
    /** 强制从后端重拉会话列表（如项目删除后归属被复位，需刷新分桶）。保留已缓存的 messages。 */
    refreshList: () => Promise<void>;
    /** 空数组表示确实无消息，null 表示读取失败或已删除，不能创建空 Chat */
    loadMessages: (convId: string, signal?: AbortSignal) => Promise<Message[] | null>;
    /** 强制从后端重拉单会话消息并覆盖缓存（渠道消息实时到达时用，绕过缓存） */
    reloadMessages: (convId: string, canApply?: () => boolean) => Promise<Message[] | null>;
    /** 新增会话：乐观入内存 + 写穿后端（后台）。不自动激活，激活由路由承载 */
    addConversation: (conv: ConversationInput) => void;
    /** 用一轮结束后的最终消息整体替换会话历史 + 写穿后端（流式过程中不落库） */
    replaceMessages: (convId: string, messages: Message[], onMerged?: (messages: Message[]) => void) => void;
    /** 用后端下发的 AI 标题更新内存会话标题（仅改内存镜像；后端已落库为权威真源，不再写穿） */
    applyGeneratedTitle: (convId: string, title: string) => void;
    /** 重命名会话（后端成功后同步内存 + 轻量 PATCH；不传 messages） */
    renameConversation: (convId: string, title: string, expected?: string) => Promise<boolean>;
    setCurrentConversation: (convId: string | null) => void;
    /** 设置某会话的「压缩中」状态（由 chatRegistry 的 onData 收到后端瞬态 data-compaction 时调用） */
    setCompacting: (convId: string, value: boolean) => void;
    /** 设置某会话的「正在重试」状态（由 chatRegistry 的 onData 收到后端瞬态 data-retry 时调用；undefined 清除） */
    setRetrying: (convId: string, notice: RetryNotice | undefined) => void;
    /** 移动会话到项目（后端成功后同步内存；projectId 为 null 表示移出到未分组） */
    moveConversation: (convId: string, projectId: string | null) => Promise<boolean>;
    /** 已建档的会话立即保存模型引用，null 表示跟随全局默认。 */
    setConversationModel: (id: string, ref: string | null) => Promise<boolean>;
    /** 设置/清除已落库会话的风格覆盖（后端成功后同步内存） */
    setConversationPersona: (convId: string, personaId: string | null) => Promise<boolean>;
    /** 设置/清除草稿会话的风格覆盖；首条消息落库后写入会话 */
    setDraftPersona: (convId: string, personaId: string | null) => void;
    deleteConversation: (convId: string) => Promise<boolean>;
    /** 清空所有会话 */
    clearAll: () => Promise<boolean>;
}

// hydrate 去重：React StrictMode 会重复触发挂载 effect，用共享 promise 保证只加载一次
let hydratePromise: Promise<void> | null = null;
// 列表读取期间发生的本地操作按字段合并，不能因一个会话的修改丢掉同批渠道更新。
interface ListRead {
    removed: Set<string>;
    created: Set<string>;
    changes: Map<string, Partial<ConversationMeta>>;
}
let pendingList: ListRead | undefined;
function recordChange(id: string, patch: Partial<ConversationMeta>) {
    if (pendingList) pendingList.changes.set(id, { ...pendingList.changes.get(id), ...patch });
}

// 同一会话的 PATCH 按点击顺序发出，避免请求与响应乱序。不同会话互不阻塞。
const metadataWrites = new Map<string, { done: Promise<boolean>; baseline: ConversationMeta }>();
// 用户可能在切换模型后立即按下发送，不能用上一次选择提前发出请求。
const modelWrites = new Map<string, Promise<boolean>>();
export async function waitForModelSelection(id: string) {
    const write = modelWrites.get(id);
    if (write && !(await write)) throw new Error('模型选择未保存，请确认后重试');
}
function updateMetadata(
    id: string,
    field: 'title' | 'projectId' | 'personaId' | 'modelRef',
    send: (row: ConversationMeta) => ReturnType<typeof moveConversationApi>
): Promise<boolean> {
    const { removal } = useChatStore.getState();
    if (removal && (!removal.id || removal.id === id)) return Promise.resolve(false);
    const previous = metadataWrites.get(id);
    // 排队期间只有本队列成功提交的变化能推进原值。冲突刷新得到的远端新值尚未经过用户确认。
    const current = useChatStore.getState().conversations.find((item) => item.id === id);
    if (!current) return Promise.resolve(false);
    const baseline = previous?.baseline ?? { ...current };
    const write = (async () => {
        if (previous) await previous.done;
        if (saving.has(id)) await finishSaves(id);
        const row = useChatStore.getState().conversations.find((item) => item.id === id);
        if (!row) return false;
        const { code, data } = await send(baseline);
        if (code === 409 || code === 404) {
            await useChatStore.getState().refreshList();
            return false;
        }
        if (code !== SUCCESS_CODE || data?.id !== id) return false;
        const patch = field === 'title' ? { title: data.title, titleAuto: data.titleAuto } : { [field]: data[field] };
        Object.assign(baseline, patch);
        recordChange(id, { ...patch, updatedAt: data.updatedAt });
        useChatStore.setState((state) => ({
            conversations: state.conversations.map((row) =>
                row.id === id ? { ...row, ...patch, updatedAt: Math.max(row.updatedAt, data.updatedAt) } : row
            )
        }));
        return true;
    })()
        .catch(() => false)
        .finally(() => {
            if (metadataWrites.get(id)?.done === write) metadataWrites.delete(id);
        });
    if (field === 'modelRef') {
        modelWrites.set(id, write);
        void write.finally(() => {
            if (modelWrites.get(id) === write) modelWrites.delete(id);
        });
    }
    metadataWrites.set(id, { done: write, baseline });
    return write;
}

// 路由、StrictMode 和启动恢复会并发读取同一历史，共用在途请求。
interface HistoryRead {
    controller: AbortController;
    request: Promise<Message[] | null>;
    readers: number;
}
const pendingHistory = new Map<string, HistoryRead>();
const pendingReloads = new Map<string, AbortController>();

function cancelReload(id: string) {
    pendingReloads.get(id)?.abort();
    pendingReloads.delete(id);
}

function cancelReads(id: string) {
    pendingHistory.get(id)?.controller.abort();
    pendingHistory.delete(id);
    cancelReload(id);
}

// 路由离开只释放自己的读取；启动恢复仍在等同一份历史时不能中止共享请求。
function subscribeHistory(id: string, read: HistoryRead, signal?: AbortSignal) {
    read.readers++;
    signal?.addEventListener(
        'abort',
        () => {
            if (--read.readers === 0 && pendingHistory.get(id) === read) {
                pendingHistory.delete(id);
                read.controller.abort();
            }
        },
        { once: true }
    );
    return read.request;
}

export const useChatStore = create<ChatState & ChatActions>((set, get) => ({
    conversations: [],
    messagesById: {},
    attentionById: new Map(),
    questionDraftsByConversation: {},

    setQuestionDraft: (convId, key, draft) =>
        set((state) => ({
            questionDraftsByConversation: {
                ...state.questionDraftsByConversation,
                [convId]: { ...state.questionDraftsByConversation[convId], [key]: draft }
            }
        })),
    clearQuestionDraft: (convId, key) =>
        set((state) => ({
            questionDraftsByConversation: {
                ...state.questionDraftsByConversation,
                [convId]: Object.fromEntries(
                    Object.entries(state.questionDraftsByConversation[convId] ?? {}).filter(([id]) => id !== key)
                )
            }
        })),
    pruneQuestionState: (convId, messages) => {
        const alive = new Set(
            messages.flatMap((msg) =>
                (msg.parts ?? []).flatMap((part) =>
                    'toolCallId' in part ? [JSON.stringify([msg.id, part.toolCallId])] : []
                )
            )
        );
        set((state) => ({
            questionDraftsByConversation: {
                ...state.questionDraftsByConversation,
                [convId]: Object.fromEntries(
                    Object.entries(state.questionDraftsByConversation[convId] ?? {}).filter(([key]) => alive.has(key))
                )
            }
        }));
    },
    currentConversationId: null,
    listLoaded: false,
    listStatus: 'loading',
    compactingById: {},
    retryingById: {},
    approvalById: {},
    setApproval: (id, selection) => {
        set((state) => ({ approvalById: { ...state.approvalById, [id]: selection } }));
    },
    draftPersonaById: {},

    hydrate: () => (hydratePromise ??= get().refreshList()),

    refreshList: async () => {
        // 启动请求可能晚于事件触发的刷新返回，旧响应不能覆盖较新的列表或错误状态。
        const read: ListRead = { removed: new Set(), created: new Set(saving.keys()), changes: new Map() };
        pendingList = read;
        if (get().listStatus === 'error') set({ listStatus: 'retrying' });
        try {
            const res = await fetchConversationsApi();
            if (read !== pendingList) return;
            if (res.code === SUCCESS_CODE && Array.isArray(res.data)) {
                pendingList = undefined;
                const incoming = res.data
                    .filter((row) => !read.removed.has(row.id))
                    .map((row) => {
                        const patch = read.changes.get(row.id);
                        if (!patch || (patch.updatedAt !== undefined && row.updatedAt > patch.updatedAt)) return row;
                        return { ...row, ...patch };
                    });
                const ids = new Set(incoming.map((row) => row.id));
                const local = get().conversations.filter((row) => {
                    if (ids.has(row.id) || read.removed.has(row.id)) return false;
                    const messages = get().messagesById[row.id];
                    return (
                        read.created.has(row.id) || read.changes.has(row.id) || (messages && !confirmed.has(messages))
                    );
                });
                set({
                    conversations: [...local, ...incoming],
                    listLoaded: true,
                    listStatus: 'ready'
                });
                return;
            }
        } catch {
            // 网络异常与失败信封使用同一重试入口，保留已加载的会话和草稿。
        }
        if (read === pendingList) {
            pendingList = undefined;
            set({ listStatus: 'error' });
        }
    },

    rewindingIds: new Set(),
    setRewinding: (id, active) =>
        set((state) => {
            const rewindingIds = new Set(state.rewindingIds);
            if (active) rewindingIds.add(id);
            else rewindingIds.delete(id);
            return { rewindingIds };
        }),
    invalidateRewoundHistory: (meta) => {
        // 服务端已截断会话。丢弃旧快照并走页面首读，避免刷新失败后把已回滚的内容重新发给模型。
        const id = meta.id;
        cancelReads(id);
        useWorkspacePanelStore.getState().release(id);
        set((state) => {
            const messagesById = { ...state.messagesById };
            delete messagesById[id];
            const attentionById = new Map(state.attentionById);
            attentionById.delete(id);
            return {
                messagesById,
                attentionById,
                conversations: state.conversations.map((row) => (row.id === id ? meta : row))
            };
        });
    },
    releaseHistory: (id, canRelease) => {
        const state = get();
        if (state.currentConversationId === id) return;
        cancelReload(id);
        const messages = state.messagesById[id];
        // 实例淘汰时保存可能尚未完成。写入结束后仅释放原版本，不能误删重新打开的会话或失败副本。
        if (messages && !confirmed.has(messages) && saving.has(id)) {
            void finishSaves(id).then(() => {
                const current = get();
                if (current.messagesById[id] !== messages || !confirmed.has(messages) || canRelease?.() === false)
                    return;
                current.releaseHistory(id);
            });
            return;
        }
        if (messages && confirmed.has(messages)) {
            const messagesById = { ...state.messagesById };
            delete messagesById[id];
            set({ messagesById });
        }
    },
    loadMessages: (convId, signal) => {
        if (signal?.aborted) return Promise.resolve(null);
        const cached = get().messagesById[convId];
        if (cached) return Promise.resolve(cached);
        const pending = pendingHistory.get(convId);
        if (pending) return subscribeHistory(convId, pending, signal);
        const controller = new AbortController();

        const request = Promise.resolve()
            .then(() => (controller.signal.aborted ? null : fetchConversationApi(convId, true, controller.signal)))
            .then(
                (res) => {
                    // 删除或清空后忽略旧请求。渠道重载若已写入更新的消息，不能被首读覆盖。
                    if (!res || pendingHistory.get(convId)?.request !== request) return null;
                    const current = get().messagesById[convId];
                    if (current) return current;
                    if (res.code !== SUCCESS_CODE || res.data?.id !== convId || !Array.isArray(res.data.messages))
                        return null;
                    const messages = res.data.messages;
                    confirmed.add(messages);
                    useInlineEditStore.getState().prune(convId, messages);
                    set((state) => cacheMessages(state, convId, messages));
                    if (get().questionDraftsByConversation[convId]) get().pruneQuestionState(convId, messages);
                    return messages;
                },
                () => null
            )
            .finally(() => {
                if (pendingHistory.get(convId)?.request === request) pendingHistory.delete(convId);
            });
        const read = { controller, request, readers: 0 };
        pendingHistory.set(convId, read);
        return subscribeHistory(convId, read, signal);
    },

    reloadMessages: async (convId, canApply) => {
        // 渠道、任务和回滚可同时刷新。只有最新请求可以更新历史和提问草稿。
        cancelReload(convId);
        const controller = new AbortController();
        pendingReloads.set(convId, controller);
        try {
            const res = await fetchConversationApi(convId, true, controller.signal);
            if (controller.signal.aborted || (canApply && !canApply())) return null;
            if (res.code !== SUCCESS_CODE || res.data?.id !== convId || !Array.isArray(res.data.messages)) {
                throw new Error(res.message || '重载会话失败，请重试');
            }
            const messages = res.data.messages;
            confirmed.add(messages);
            useInlineEditStore.getState().prune(convId, messages);
            set((state) => cacheMessages(state, convId, messages));
            get().pruneQuestionState(convId, messages);
            return messages;
        } catch (error) {
            if (controller.signal.aborted) return null;
            throw error;
        } finally {
            if (pendingReloads.get(convId) === controller) pendingReloads.delete(convId);
        }
    },

    addConversation: (conv) => {
        pendingList?.created.add(conv.id);
        const meta: ConversationMeta = {
            id: conv.id,
            title: conv.title,
            projectId: conv.projectId,
            personaId: conv.personaId,
            modelRef: useModelStore.getState().byId[conv.id],
            createdAt: conv.createdAt,
            updatedAt: conv.updatedAt
        };
        set((state) => ({
            conversations: [meta, ...state.conversations.filter((c) => c.id !== conv.id)],
            ...cacheMessages(state, conv.id, conv.messages),
            draftPersonaById: { ...state.draftPersonaById, [conv.id]: undefined }
        }));
        useModelStore.getState().choose(conv.id);
        // 建会话写穿后端（后台，hideError：失败由 onFinish 的保存补建，不打扰用户）
        confirmSave(
            conv.id,
            conv.messages,
            saveConversationApi(
                conv.id,
                {
                    title: conv.title,
                    projectId: conv.projectId,
                    personaId: conv.personaId,
                    modelRef: meta.modelRef,
                    createdAt: conv.createdAt,
                    baseMessageIds: [],
                    messages: conv.messages
                },
                true
            )
        );
    },

    replaceMessages: (convId, messages, onMerged) => {
        const previous = get().messagesById[convId];
        const baseMessageIds = confirmedMessageIds(previous);
        // 末轮替换由服务端随流提交。此次 PUT 仍以旧回答为基线，但紧随其后的请求必须核对新回答，
        // 否则 PUT 尚在途中或丢失时，追问会携带已失效的旧 ID 并收到 409。
        const reply = messages.at(-1);
        const replaced =
            reply?.role === 'assistant' &&
            previous?.at(-1)?.role === 'assistant' &&
            previous.length === messages.length &&
            previous.at(-1)?.id !== reply.id;
        pendingBases.set(messages, replaced ? messages.map((m) => m.id) : baseMessageIds);
        cancelReload(convId);
        const meta = get().conversations.find((c) => c.id === convId);
        set((state) => ({
            ...cacheMessages(state, convId, messages),
            conversations: state.conversations.map((c) => (c.id === convId ? { ...c, updatedAt: Date.now() } : c))
        }));
        if (!meta) return;
        // 写穿后端；失败由 request 拦截器统一 toast
        confirmSave(
            convId,
            messages,
            saveConversationApi(convId, {
                title: meta.title,
                projectId: meta.projectId,
                personaId: meta.personaId,
                modelRef: meta.modelRef,
                createdAt: meta.createdAt,
                baseMessageIds,
                messages
            }),
            onMerged
        );
        get().pruneQuestionState(convId, messages);
    },

    setCurrentConversation: (convId) => set({ currentConversationId: convId }),

    setCompacting: (convId, value) =>
        set((s) => {
            if (!!s.compactingById[convId] === value) return s;
            // 结束后移除键，避免每次状态更新都复制全部历史会话的空标记。
            const compactingById = { ...s.compactingById };
            if (value) compactingById[convId] = true;
            else delete compactingById[convId];
            return { compactingById };
        }),

    setRetrying: (convId, notice) =>
        set((s) => {
            if (!notice && !s.retryingById[convId]) return s;
            const retryingById = { ...s.retryingById };
            if (notice) retryingById[convId] = notice;
            else delete retryingById[convId];
            return { retryingById };
        }),

    applyGeneratedTitle: (convId, title) => {
        const next = title.trim();
        if (!next || get().conversations.find((row) => row.id === convId)?.titleAuto) return;
        recordChange(convId, { title: next, titleAuto: true });
        set((state) => ({
            conversations: state.conversations.map((c) =>
                c.id === convId ? { ...c, title: next, titleAuto: true } : c
            )
        }));
    },

    renameConversation: async (convId, title, expected) => {
        const next = title.trim();
        if (!next) return false;
        return updateMetadata(convId, 'title', (row) => renameConversationApi(convId, next, expected ?? row.title));
    },

    moveConversation: (convId, projectId) =>
        updateMetadata(convId, 'projectId', (row) => moveConversationApi(convId, projectId, row.projectId ?? null)),

    setConversationModel: (id, ref) =>
        updateMetadata(id, 'modelRef', (row) => setConversationModelApi(id, ref, row.modelRef ?? null)),
    setConversationPersona: (convId, personaId) =>
        updateMetadata(convId, 'personaId', (row) =>
            setConversationPersonaApi(convId, personaId, row.personaId ?? null)
        ),

    setDraftPersona: (convId, personaId) => {
        set((state) => ({
            draftPersonaById: { ...state.draftPersonaById, [convId]: personaId ?? undefined }
        }));
    },

    removal: null,
    deleteConversation: async (convId) => {
        if (get().removal) return false;
        set({ removal: { id: convId } });
        try {
            await metadataWrites.get(convId)?.done;
            await finishSaves(convId);
            const response = await deleteConversationApi(convId);
            if (response.code !== SUCCESS_CODE) return false;
            // 后端确认删除后才释放缓存与授权，失败时用户仍保有原会话。
            pendingList?.removed.add(convId);
            cancelReads(convId);
            useInlineEditStore.getState().prune(convId);
            useModelStore.getState().choose(convId);
            useComposerDraftStore.getState().forget(convId);
            useWorkspacePanelStore.getState().forget(convId);
            set((state) => {
                const attentionById = new Map(state.attentionById);
                attentionById.delete(convId);
                const { [convId]: _removed, ...rest } = state.messagesById;
                const { [convId]: _approval, ...approvalById } = state.approvalById;
                const { [convId]: _retry, ...retryingById } = state.retryingById;
                const { [convId]: _compact, ...compactingById } = state.compactingById;
                return {
                    conversations: state.conversations.filter((c) => c.id !== convId),
                    messagesById: rest,
                    retryingById,
                    compactingById,
                    attentionById,
                    approvalById,
                    questionDraftsByConversation: Object.fromEntries(
                        Object.entries(state.questionDraftsByConversation).filter(([id]) => id !== convId)
                    ),
                    draftPersonaById: Object.fromEntries(
                        Object.entries(state.draftPersonaById).filter(([id]) => id !== convId)
                    ),
                    currentConversationId: state.currentConversationId === convId ? null : state.currentConversationId
                };
            });
            return true;
        } finally {
            set({ removal: null });
        }
    },

    clearAll: async () => {
        if (get().removal) return false;
        set({ removal: {} });
        try {
            await Promise.all([...metadataWrites.values()].map((entry) => entry.done));
            await finishSaves();
            const response = await clearConversationsApi();
            if (response.code !== SUCCESS_CODE) return false;
            pendingList = undefined;
            for (const id of pendingHistory.keys()) cancelReads(id);
            for (const id of pendingReloads.keys()) cancelReload(id);
            useInlineEditStore.setState({ edits: [] });
            useModelStore.setState({ byId: {} });
            useComposerDraftStore.getState().clear();
            useWorkspacePanelStore.getState().forgetAll();
            set({
                conversations: [],
                listLoaded: true,
                listStatus: 'ready',
                approvalById: {},
                messagesById: {},
                attentionById: new Map(),
                retryingById: {},
                compactingById: {},
                draftPersonaById: {},
                questionDraftsByConversation: {},
                currentConversationId: null
            });
            return true;
        } finally {
            set({ removal: null });
        }
    }
}));
