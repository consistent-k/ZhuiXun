import type {
    ApprovalMode,
    CompactionMarker,
    ConversationExportPackage,
    ConversationMeta,
    ConversationOrigin,
    ConversationSaveResult
} from '@zhuixun/shared';

import type { ProjectRoot } from '@/modules/projects';

export type { ConversationMeta, ConversationOrigin } from '@zhuixun/shared';

/**
 * 单条消息（与前端 `types/chat.d.ts` 的 `Message` 对齐）。
 * `parts` 为 AI SDK 的 `UIMessagePart`，后端仅透明持久化、不解析其结构
 * （前后端通过 HTTP JSON 契约解耦，这里的 opaque payload 不引入 SDK 类型）。
 */
export interface StoredMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    timestamp?: number;
    parts?: unknown[];
    /** UIMessage.metadata（如本轮最后一步 usage）；后端仅透明持久化、不解析其结构，供历史会话还原用量展示。 */
    metadata?: unknown;
}

/**
 * 上下文压缩检查点：问答过程中自动压缩上下文（类 Claude Code /compact）的持久化状态。
 * 发生压缩后记录「早期消息摘要 + 保留边界」，后续每轮据此重建喂给模型的输入（摘要 + 边界之后的近期消息），
 * 避免每轮重复摘要。磁盘与界面始终保留全量原始 messages（非破坏式），本检查点仅服务端重建模型输入时使用。
 */
export interface CompactionCheckpoint {
    /** 对边界之前所有消息生成的摘要文本（滚动压缩时会把旧摘要并入新摘要）。 */
    summary: string;
    /** 保留区首条消息的 id（该消息及其之后原样保留，之前的被摘要替代）。 */
    boundaryMessageId: string;
    /** 本检查点生成时间戳。 */
    createdAt: number;
    /** 被折叠进摘要的消息条数（累计），仅供展示/排障。 */
    summarizedCount: number;
    /** 压缩前的估算/已知 token 数，仅供展示/排障。 */
    tokensBefore?: number;
}

/** 会话全量（落盘为单文件 `<id>.json`） */
export interface SavedConversation {
    version: number;
    id: string;
    title: string;
    /** 标题是否由 AI 自动生成；置位后整单 upsert 不再覆盖标题（见 upsert 的标题锁），保证自动标题稳定。 */
    titleAuto?: boolean;
    /** 仅服务端写入，用于审批与客户端交互续跑。 */
    approvalTurn?: ApprovalTurn;
    /** 归属项目 id；缺省（undefined）表示「未分组」。移动会话只改此字段，不搬文件。 */
    projectId?: string;
    /** 会话级表达风格覆盖；缺省表示跟随全局默认。 */
    personaId?: string;
    /** 仅记录手动选择的提供方/模型，缺省时随全局默认变化。 */
    modelRef?: string;
    /** 会话来源；缺省表示桌面端普通会话，渠道会话带 origin。 */
    origin?: ConversationOrigin;
    createdAt: number;
    updatedAt: number;
    messages: StoredMessage[];
    /** 上下文压缩检查点；缺省表示该会话尚未发生自动压缩。 */
    compaction?: CompactionCheckpoint;
    /**
     * 工作目录快照：发起会话时冻结的项目根集合（primary=shell cwd）。一旦写入即不随项目后续改动变化，
     * 保证历史会话仍在各自发起时的目录执行；缺省表示该会话未绑定项目目录（走临时工作区）。
     */
    roots?: ProjectRoot[];
}

/** 导出包：全部会话的全量快照，供下载/导入 */
export type ConversationExport = ConversationExportPackage<SavedConversation>;

/** upsert 入参；`updatedAt` 由服务端赋值，`createdAt` 缺省时沿用已存在值或取当前时间 */
export interface ConversationUpsert {
    /** 客户端上一次读取的消息顺序。缺省兼容既有导入和内部整单写入。 */
    baseMessageIds?: string[];
    title: string;
    /** 自动标题标记；缺省时 upsert 沿用已存值，不会把已置位的标记清掉。 */
    titleAuto?: boolean;
    /** 初始项目和表达风格仅在建档时写入，后续通过各自的元数据接口更新。 */
    projectId?: string;
    personaId?: string;
    /** 仅记录手动选择的提供方/模型，缺省时随全局默认变化。 */
    modelRef?: string;
    origin?: ConversationOrigin;
    createdAt?: number;
    messages: StoredMessage[];
    /** 压缩检查点；缺省时 upsert 沿用会话已存检查点（避免每轮落库把检查点清掉）。 */
    compaction?: CompactionCheckpoint;
    /** 工作目录快照（仅首轮写入；已存快照则冻结不覆盖）。 */
    roots?: ProjectRoot[];
}

/** 追加消息（一轮对话落库）时可选的会话元信息。 */
export interface ApprovalTurn {
    planAction?: 'create' | 'unlinked';
    turnId: string;
    mode: ApprovalMode;
    pending?: Pick<StoredMessage, 'id' | 'parts'>;
}

export interface TurnMeta {
    historyGuard?: { baseMessageIds?: string[]; expectedReplyId?: string; finishing?: boolean };
    /** 对话轮次携带的是启动时的快照，仅建档时采用，避免迟到的结果还原已清空的归属或风格。 */
    initialSettingsOnly?: boolean;
    /** 后台任务结果仅能追加到仍有原始触发消息的会话。 */
    replyToUserId?: string;
    /** 已绑定的后台任务可能在排队期间失去所属会话。 */
    requireExisting?: boolean;
    approvalTurn?: ApprovalTurn;
    /** 非 AI 命名（titleAuto 未置位）时可用于更新标题。 */
    title?: string;
    projectId?: string;
    /** 会话级表达风格覆盖；缺省时沿用已存值。 */
    personaId?: string;
    /** 仅记录手动选择的提供方/模型，缺省时随全局默认变化。 */
    modelRef?: string;
    /** 工作目录快照；仅首轮（尚无快照）写入。 */
    roots?: ProjectRoot[];
}

export class ConversationConflictError extends Error {
    constructor(message = '这项设置已在其他位置更改，请核对最新内容后重试') {
        super(message);
    }
}

/**
 * 会话模块对外契约（模块外只经此接口使用）。
 * 实现是 ConversationStore；接口刻意不含私有队列/缓存细节。
 */
export interface IConversationService {
    readHistory(): Promise<ConversationHistoryEvent[]>;
    list(projectId?: string | null): Promise<ConversationMeta[]>;
    get(id: string): Promise<SavedConversation | null>;
    upsert(id: string, input: ConversationUpsert): Promise<ConversationSaveResult<StoredMessage>>;
    appendMessages(id: string, incoming: StoredMessage[], meta?: TurnMeta): Promise<ConversationMeta>;
    updateProjectId(id: string, projectId: string | null, expected?: string | null): Promise<ConversationMeta | null>;
    updateModelRef(id: string, modelRef: string | null, expected?: string | null): Promise<ConversationMeta | null>;
    reconcileModels(name: string, next?: { name: string; models: string[] }): Promise<void>;
    updatePersonaId(id: string, personaId: string | null, expected?: string | null): Promise<ConversationMeta | null>;
    updateTitle(
        id: string,
        title: string,
        opts?: { auto?: boolean; onlyIfUnlocked?: boolean; expected?: string }
    ): Promise<ConversationMeta | null>;
    truncateFrom(
        id: string,
        messageId: string,
        restoreFiles?: (turnIds: string[]) => Promise<void>
    ): Promise<ConversationMeta | null>;
    updateCompaction(
        id: string,
        checkpoint: CompactionCheckpoint,
        commit?: {
            expected: Pick<SavedConversation, 'messages' | 'compaction'>;
            manualMarker?: CompactionMarker;
        }
    ): Promise<boolean>;
    handleProjectRemoval(
        projectId: string,
        cascade: boolean,
        guard?: (ids: readonly string[], remove: () => Promise<void>) => Promise<void>
    ): Promise<string[]>;
    delete(id: string): Promise<void>;
    clear(beforeRemove?: (ids: readonly string[]) => Promise<void>): Promise<number>;
    exportOne(id: string): Promise<SavedConversation | null>;
    exportAll(): Promise<ConversationExport>;
    importMany(
        conversations: unknown
    ): Promise<{ imported: number; remapped: Record<string, string>; mappings?: Array<{ from: string; to: string }> }>;
}

/** history.jsonl 的一行：会话变更事件的 append-only 审计日志 */
export interface ConversationHistoryEvent {
    /** 事件时间（ISO 8601） */
    time: string;
    /** 事件类型 */
    event: 'save' | 'delete' | 'clear';
    id?: string;
    title?: string;
    createdAt?: number;
    updatedAt?: number;
    /** 保存时的消息条数 */
    messageCount?: number;
}
