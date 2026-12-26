import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import type {
    ApprovalMode,
    CompactionMarker,
    ConversationExportPackage,
    ConversationMeta,
    ConversationOrigin,
    ConversationSaveResult
} from '@zhuixun/shared';
import dayjs from 'dayjs';

import { validateQuestionMessages } from '@/agent/tools/question-validation';
import { SerialQueue, writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import type { ProjectRoot } from '@/modules/projects';
import { getTaskStore } from '@/modules/tasks';
import { isValidId } from '@/platform/fs/id';
import { createLogger } from '@/platform/logging/index';

export type { ConversationMeta, ConversationOrigin } from '@zhuixun/shared';

const log = createLogger('Conversations');

/** 序列化版本，便于后续演进会话文件结构 */
const CURRENT_VERSION = 1;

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

/**
 * 仅允许安全字符的 id：id 会拼进文件名，必须杜绝路径穿越（如 `../`）。
 * 前端用 `crypto.randomUUID()` 生成，形如 uuid；这里放宽到字母数字下划线连字符。
 */
export function isValidConversationId(id: string): boolean {
    // 会话文件与 index.json 同目录，大小写不敏感的文件系统也不能让写入覆盖索引。
    return isValidId(id) && id.toLowerCase() !== 'index';
}

/**
 * 会话根目录：与技能/记忆同源，落在用户可写目录 `~/.zhuixun/sessions/`，不写进代码库。
 * 可用 env `SESSIONS_USER_DIR` 覆盖（与 `SKILLS_USER_DIR` / `MEMORY_USER_DIR` 对齐）。
 * 基于 os.homedir()，dev（tsx 跑 src）与打包（app.js 在只读 resources）两形态指向同一用户目录。
 */
function resolveSessionsDir(): string {
    return paths.sessionsDir();
}

function toMeta(conv: SavedConversation): ConversationMeta {
    return {
        id: conv.id,
        title: conv.title,
        titleAuto: conv.titleAuto,
        projectId: conv.projectId,
        personaId: conv.personaId,
        modelRef: conv.modelRef,
        origin: conv.origin,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt
    };
}

/** 列表按最近更新倒序，与侧栏展示一致 */
function sortMetas(metas: ConversationMeta[]): ConversationMeta[] {
    return [...metas].sort((a, b) => b.updatedAt - a.updatedAt);
}

function isConversationMeta(value: unknown): value is ConversationMeta {
    if (!value || typeof value !== 'object') return false;
    const meta = value as Partial<ConversationMeta>;
    return (
        typeof meta.id === 'string' &&
        isValidConversationId(meta.id) &&
        typeof meta.title === 'string' &&
        typeof meta.createdAt === 'number' &&
        Number.isFinite(meta.createdAt) &&
        typeof meta.updatedAt === 'number' &&
        Number.isFinite(meta.updatedAt)
    );
}

/**
 * 按既有落盘 JSON 语义捕获 opaque 消息/工具输出（支持 toJSON，忽略函数属性）。
 * 不能对这些载荷直接 structuredClone：SDK finalMessages 可保留工具结果的 toJSON 方法。
 * 压缩 CAS 的 expected 不经过此投影，避免抹平 undefined 等严格比较差异。
 */
function snapshotPersistedData<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * 消息时间戳以**首次落库**为准：同 id 的消息沿用已存时间戳，新消息才取调用方值（缺省为本次保存时刻）。
 *
 * 前端写穿与后端 persistTurn 每次都整单 upsert、且都给每条消息填 `Date.now()`，若不在这里收口，
 * 每保存一次所有历史消息的时间都被改写为同一时刻（实测会话里 user/assistant 时间戳完全相同）。
 * 后端在请求开始时先落 user 消息、流结束再落 assistant，因此两者各自得到真实的发生时刻。
 */
function preserveMessageTimestamps(
    incoming: StoredMessage[],
    previous: StoredMessage[] | undefined,
    now: number
): StoredMessage[] {
    const known = new Map<string, number>();
    for (const m of previous ?? []) {
        if (typeof m.timestamp === 'number') known.set(m.id, m.timestamp);
    }
    return incoming.map((m) => ({ ...m, timestamp: known.get(m.id) ?? m.timestamp ?? now }));
}

function isToolOrFile(part: unknown) {
    const type = (part as { type?: unknown } | null)?.type;
    return typeof type === 'string' && (type.startsWith('tool-') || type === 'dynamic-tool' || type === 'file');
}

/**
 * 合并消息：已存顺序为底，新 id 追加，同 id 以新内容覆盖但保留首次落库时间戳。
 * 用于 `appendMessages` —— 请求起始与 onFinish 各自带来同一批历史消息，按 id 去重才不会重复落盘。
 */
function mergeMessages(existing: StoredMessage[], incoming: StoredMessage[], now: number): StoredMessage[] {
    const positions = new Map(existing.map((m, i) => [m.id, i]));
    const merged = existing.map((m) => ({ ...m }));
    for (const msg of incoming) {
        const at = positions.get(msg.id);
        if (at === undefined) {
            positions.set(msg.id, merged.length);
            merged.push({ ...msg, timestamp: msg.timestamp ?? now });
        } else {
            merged[at] = { ...msg, timestamp: merged[at].timestamp ?? msg.timestamp ?? now };
        }
    }
    return merged;
}

/** 由首条用户消息派生标题（与前端 send() 的截断规则一致）。 */
export function deriveTitleFromMessages(messages: StoredMessage[]): string {
    const firstUser = messages.find((m) => m.role === 'user');
    const text = firstUser?.content?.trim() || '新会话';
    return text.slice(0, 20) + (text.length > 20 ? '...' : '');
}

/**
 * 会话仓储：每会话一个 JSON 文件 + 一份 `index.json` 元信息索引。
 * 写操作走串行队列 + 原子写（临时文件 rename），避免并发落库损坏文件或索引，
 * 范式与 `features/memory/store.ts` 一致。
 */
export class ConversationStore {
    private readonly dir: string;
    private readonly indexPath: string;
    private readonly historyPath: string;
    private indexGeneration = 0;
    private indexCache: ConversationMeta[] | null = null;
    private readonly queue = new SerialQueue();

    constructor(dir = resolveSessionsDir()) {
        this.dir = dir;
        this.indexPath = path.join(dir, 'index.json');
        this.historyPath = path.join(dir, 'history.jsonl');
    }

    private conversationPath(id: string): string {
        return path.join(this.dir, `${id}.json`);
    }

    /** 会话附件目录 <dir>/<id>/（对话上传的图片/PDF 落此，随会话删除清理）。 */
    private uploadsPath(id: string): string {
        return path.join(this.dir, id);
    }

    private async loadIndex(): Promise<ConversationMeta[]> {
        if (this.indexCache) return this.indexCache;
        // 会话文件先于索引提交，崩溃后合法索引也可能过期。冷启动以文件为准。
        const generation = this.indexGeneration;
        const index = await this.rebuildIndex();
        // 重建期间可能已提交会话文件但索引写失败。旧扫描结果不得复活失效缓存。
        if (generation !== this.indexGeneration) return this.loadIndex();
        // 并发冷读或重建仅能初始化缓存，不能覆盖期间成功写入的索引。
        return (this.indexCache ??= index);
    }

    /** 扫描目录重建索引；跳过 `index.json` 与解析失败的单个文件 */
    private async rebuildIndex(cached: readonly ConversationMeta[] = []): Promise<ConversationMeta[]> {
        let files: string[];
        try {
            files = await fs.readdir(this.dir);
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
            throw err;
        }
        // 批量操作还须处理正文已移除但仍有关联附件的缓存项；同名文件存在时只认磁盘归属。
        const names = new Set(files);
        const metas = cached.filter((m) => !names.has(m.id + '.json'));
        for (const file of files) {
            if (!file.endsWith('.json') || file === 'index.json') continue;
            try {
                const raw = await fs.readFile(path.join(this.dir, file), 'utf8');
                const conv: unknown = JSON.parse(raw);
                // 重建同样校验元信息，避免 {} 等坏文件再次污染索引；文件名必须与 id 一致。
                if (!isConversationMeta(conv) || file !== `${conv.id}.json`) continue;
                metas.push(toMeta(conv as SavedConversation));
            } catch (err) {
                log.error('跳过损坏的会话文件', { file, err });
            }
        }
        return sortMetas(metas);
    }

    private async persistIndex(metas: ConversationMeta[]): Promise<void> {
        const next = sortMetas(metas);
        try {
            await writeFileAtomic(this.indexPath, JSON.stringify(next, null, 2));
        } catch (err) {
            this.indexGeneration++;
            this.indexCache = null;
            throw err;
        }
        this.indexCache = next;
    }

    /** 追加一条变更事件到 history.jsonl（append-only 审计日志）；best-effort，失败不影响主写入 */
    private async appendHistory(event: ConversationHistoryEvent): Promise<void> {
        try {
            await fs.mkdir(this.dir, { recursive: true, mode: 0o700 });
            // 串行写队列内轮换，只保留当前文件和上一卷。
            const bytes = await fs.stat(this.historyPath).then(
                (s) => s.size,
                () => 0
            );
            if (bytes >= 8 * 1024 * 1024) await fs.rename(this.historyPath, this.historyPath + '.1');
            await fs.appendFile(this.historyPath, `${JSON.stringify(event)}\n`, { encoding: 'utf8', mode: 0o600 });
        } catch (err) {
            log.error('追加历史日志失败（忽略）', { err });
        }
    }

    /** 读取 history.jsonl 全部事件（按写入顺序）；容错跳过损坏行，文件不存在返回空 */
    async readHistory(): Promise<ConversationHistoryEvent[]> {
        let raw: string;
        try {
            raw = await fs.readFile(this.historyPath, 'utf8');
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
            throw err;
        }
        const events: ConversationHistoryEvent[] = [];
        for (const line of raw.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
                const value: unknown = JSON.parse(trimmed);
                // 回归：null/数字/未知事件虽可解析，却不是历史事件；与语法损坏行一样跳过。
                if (!value || typeof value !== 'object') continue;
                const event = value as Partial<ConversationHistoryEvent>;
                if (typeof event.time !== 'string' || !['save', 'delete', 'clear'].includes(event.event ?? ''))
                    continue;
                events.push(event as ConversationHistoryEvent);
            } catch {
                // 跳过损坏行
            }
        }
        return events;
    }

    /** 会话列表（仅元信息，最近更新倒序）。传 projectId 时只返回该项目的会话（null 表示未分组）。 */
    async list(projectId?: string | null): Promise<ConversationMeta[]> {
        const all = sortMetas(await this.loadIndex());
        if (projectId === undefined) return structuredClone(all);
        // 显式过滤：null / '' 表示未分组桶
        const target = projectId || undefined;
        return structuredClone(all.filter((m) => (m.projectId || undefined) === target));
    }

    /** 读取单个会话全量；不存在或 id 非法返回 null */
    async get(id: string): Promise<SavedConversation | null> {
        if (!isValidConversationId(id)) return null;
        try {
            const raw = await fs.readFile(this.conversationPath(id), 'utf8');
            return JSON.parse(raw) as SavedConversation;
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw err;
        }
    }

    /** 幂等 upsert 整个会话（建/存均走这里），返回最新元信息 */
    async upsert(id: string, input: ConversationUpsert): Promise<ConversationSaveResult<StoredMessage>> {
        if (!isValidConversationId(id)) throw new Error('非法会话 id');
        // 排队前捕获数据，避免后续消息/来源/目录修改改变已提交的保存。
        return this.saveQueued(id, snapshotPersistedData(input), 'upsert');
    }

    private saveQueued(
        id: string,
        input: ConversationUpsert,
        mode: 'upsert' | 'import'
    ): Promise<ConversationSaveResult<StoredMessage>> {
        return this.queue.run(async () => {
            validateQuestionMessages(input.messages);
            const index = await this.loadIndex();
            // 两个窗口可能同时导入相同 id。冲突检查与落盘必须在同一次排队中完成，避免后写覆盖先写。
            if (mode === 'import') {
                // history 和 export 与单会话 GET 同级，导入时避开这两个固定路径。
                while (
                    id === 'history' ||
                    id === 'export' ||
                    !isValidConversationId(id) ||
                    index.some((entry) => entry.id === id) ||
                    (await this.get(id))
                ) {
                    id = crypto.randomUUID();
                }
            }
            const existing = index.find((m) => m.id === id);
            // 读已存全量会话，沿用创建时间、压缩检查点等不应被整单写入清掉的状态。
            const existingConv = mode === 'import' ? null : await this.get(id);
            const base = input.baseMessageIds;
            const stored = existingConv?.messages ?? [];
            let merged = false;
            if (base) {
                // 回滚或删除后的旧快照不能复活已移除的消息。已知历史内的重新生成仍可按原路径替换末条回复。
                // 流结束时后端已原子替换末条回复；随后桌面写穿仍带着替换前的快照。
                const alreadyReplaced =
                    base.length === input.messages.length &&
                    input.messages.at(-1)?.role === 'assistant' &&
                    input.messages.every((m, i) => stored[i]?.id === m.id && stored[i]?.role === m.role);
                if (base.some((key, i) => stored[i]?.id !== key && !(alreadyReplaced && i === base.length - 1))) {
                    throw new ConversationConflictError('会话历史已变更，本次未保存。请复制需要保留的内容后重新加载');
                }
                // 正常整单写入只追加或续写。只有重新生成允许替换已知历史的最后一条助手回复。
                const changedAt = base.findIndex((key, i) => input.messages[i]?.id !== key);
                if (
                    changedAt !== -1 &&
                    (changedAt !== base.length - 1 ||
                        stored[changedAt]?.role !== 'assistant' ||
                        input.messages[changedAt]?.role !== 'assistant')
                ) {
                    throw new ConversationConflictError('保存内容缺少原有消息，已保留服务端历史，请核对后重新加载');
                }
                const incomingIds = new Set(input.messages.map((m) => m.id));
                if (stored.slice(base.length).some((m) => !incomingIds.has(m.id))) {
                    // 建档空请求可能晚于首轮追加，不允许空历史覆盖已开始的会话。
                    if (!base.length && !input.messages.length && existingConv) return toMeta(existingConv);
                    if (changedAt !== -1) {
                        throw new ConversationConflictError(
                            '其他窗口有新消息，本次替换未保存。请复制需要保留的内容后重新加载'
                        );
                    }
                    // 独立追加保留服务端已有顺序；本轮可能也已由流式服务落库，按 id 去重。
                    input.messages = mergeMessages(stored, input.messages.slice(base.length), Date.now());
                    validateQuestionMessages(input.messages);
                    merged = true;
                }
            }
            // 标题锁：会话一旦被 AI 自动命名（titleAuto），后续整单 upsert（含前端乐观写穿）不再覆盖标题，
            // 保证自动标题稳定；仅服务端 updateTitle 可改。titleAuto 标记缺省沿用已存值，避免被清掉。
            const titleLocked = existing?.titleAuto === true;
            const now = Date.now();
            const conv: SavedConversation = {
                version: CURRENT_VERSION,
                id,
                title: titleLocked && existing ? existing.title : input.title,
                titleAuto: input.titleAuto ?? existing?.titleAuto,
                // 移动与风格切换通过独立 PATCH 写入。整单消息可能在操作前生成，排队后须尊重最新值，包括显式清空。
                projectId: existingConv ? existingConv.projectId : input.projectId,
                personaId: existingConv ? existingConv.personaId : input.personaId,
                modelRef: existingConv ? existingConv.modelRef : input.modelRef,
                origin: input.origin ?? existing?.origin,
                createdAt: input.createdAt || existingConv?.createdAt || existing?.createdAt || now,
                updatedAt: now,
                messages: preserveMessageTimestamps(input.messages, existingConv?.messages, now),
                compaction: input.compaction ?? existingConv?.compaction,
                approvalTurn: existingConv?.approvalTurn,
                // 工作目录快照冻结：已存快照优先，仅首轮（无快照）才写入本次传入值
                roots: existingConv?.roots ?? input.roots
            };
            await writeFileAtomic(this.conversationPath(id), JSON.stringify(conv, null, 2));
            const meta = toMeta(conv);
            await this.persistIndex([...index.filter((m) => m.id !== id), meta]);
            await this.appendHistory({
                time: dayjs().toISOString(),
                event: 'save',
                id,
                title: conv.title,
                createdAt: conv.createdAt,
                updatedAt: conv.updatedAt,
                messageCount: conv.messages.length
            });
            return structuredClone(merged ? { ...meta, mergedMessages: conv.messages } : meta);
        });
    }

    /**
     * 追加/更新消息（一轮对话的落库入口）。
     *
     * 与 `upsert` 的区别：读-合并-写**全部在同一条串行队列内**完成。请求起始（user）
     * 与 onFinish（assistant）是两次并发调用，入队顺序即调用顺序，后写不会把先写覆盖掉。
     * 同 id 消息以新内容为准，但时间戳沿用首次落库值。
     *
     * `upsert` 仍保留给导入与前端整单写穿；两者共用标题锁与目录快照冻结语义。
     */
    async appendMessages(id: string, incoming: StoredMessage[], meta: TurnMeta = {}): Promise<ConversationMeta> {
        if (!isValidConversationId(id)) throw new Error('非法会话 id');
        incoming = snapshotPersistedData(incoming);
        meta = snapshotPersistedData(meta);
        return this.queue.run(async () => {
            const index = await this.loadIndex();
            const existing = await this.get(id);
            const now = Date.now();
            // 检查与追加共用写队列，避免会话在查询后被删除或回滚，又被迟到的结果重建。
            if (meta.requireExisting && !existing) throw new Error('任务所属会话已不存在');
            if (meta.replyToUserId && !existing?.messages.some((m) => m.role === 'user' && m.id === meta.replyToUserId))
                throw new Error('任务所属消息已不存在');
            const base: SavedConversation = existing ?? {
                version: CURRENT_VERSION,
                id,
                title: meta.title ?? deriveTitleFromMessages(incoming),
                projectId: meta.projectId,
                personaId: meta.personaId,
                modelRef: meta.modelRef,
                createdAt: now,
                updatedAt: now,
                messages: [],
                roots: meta.roots
            };

            // 在同一写队列内复核客户端快照，避免旧窗口的流式追加复活已回滚的历史。
            const guard = meta.historyGuard;
            const expected = guard?.expectedReplyId;
            const history = base.messages;
            const conflict = () => new ConversationConflictError('会话历史已变更，请重新加载后重试');
            const alreadyReplaced =
                expected &&
                guard?.finishing &&
                incoming.at(-1)?.role === 'assistant' &&
                history.length === incoming.length &&
                history.every((m, i) => m.id === incoming[i].id);
            if (
                guard?.baseMessageIds?.some(
                    (key, i) => history[i]?.id !== key && !(alreadyReplaced && i === history.length - 1)
                )
            )
                throw conflict();
            let previous = history;
            if (expected) {
                // 重发期间不提前覆盖原问题。仅在拿到有效回复后，一次写入新问答，断线也无需前端补写。
                const oldReply = history.at(-1);
                const question = history.at(-2);
                if (
                    (!alreadyReplaced && oldReply?.id !== expected) ||
                    oldReply?.role !== 'assistant' ||
                    question?.role !== 'user' ||
                    incoming[history.length - 2]?.role !== 'user' ||
                    history.slice(0, -1).some((m, i) => incoming[i]?.id !== m.id)
                )
                    throw conflict();
                // 手工构造重发也不能借替换末条回复移除审批、工具执行记录或附件。
                if (!alreadyReplaced && oldReply.parts?.some(isToolOrFile)) throw conflict();
                if (incoming.length === history.length - 1) return toMeta(base);
                if (!guard?.finishing || incoming.length !== history.length || incoming.at(-1)?.role !== 'assistant')
                    throw conflict();
                // 与桌面 hasReply 一致，只有空白的中断回复不能挤掉上一个有效版本。
                const reply = incoming.at(-1)!;
                if (!reply.content.trim() && !reply.parts?.some(isToolOrFile)) return toMeta(base);
                previous = history.slice(0, -1);
                incoming = incoming.slice(-2);
            }

            const conv: SavedConversation = {
                ...base,
                // 标题锁：AI 已命名（titleAuto）则任何追加都不覆盖；否则允许用 meta.title 更新。
                title: base.titleAuto ? base.title : (meta.title ?? base.title),
                projectId: meta.initialSettingsOnly ? base.projectId : (base.projectId ?? meta.projectId),
                personaId: meta.initialSettingsOnly ? base.personaId : (base.personaId ?? meta.personaId),
                // 目录快照只写一次（首轮），后续不覆盖。
                roots: base.roots ?? meta.roots,
                approvalTurn: meta.approvalTurn ?? base.approvalTurn,
                updatedAt: now,
                messages: mergeMessages(previous, incoming, now)
            };

            validateQuestionMessages(conv.messages);
            await writeFileAtomic(this.conversationPath(id), JSON.stringify(conv, null, 2));
            const out = toMeta(conv);
            await this.persistIndex([...index.filter((m) => m.id !== id), out]);
            await this.appendHistory({
                time: dayjs().toISOString(),
                event: 'save',
                id,
                title: conv.title,
                createdAt: conv.createdAt,
                updatedAt: conv.updatedAt,
                messageCount: conv.messages.length
            });
            return structuredClone(out);
        });
    }

    /** 元信息编辑在同一队列内读最新记录，并在文件写入成功后发布索引。 */
    private async updateMetadata(
        id: string,
        patch: Partial<Pick<SavedConversation, 'projectId' | 'personaId' | 'modelRef' | 'title' | 'titleAuto'>>,
        onlyIfUnlocked = false,
        guard?: { field: 'title' | 'projectId' | 'personaId' | 'modelRef'; expected?: string | null }
    ): Promise<ConversationMeta | null> {
        if (!isValidConversationId(id)) return null;
        return this.queue.run(async () => {
            const conv = await this.get(id);
            // 首轮标题生成期间用户可能已改名，必须在同一写队列中复查锁，不能只在调用模型前检查。
            if (!conv || (onlyIfUnlocked && conv.titleAuto)) return null;
            // 比较与写入共用同一队列。仅核对本次编辑的字段，不让其他字段或消息的更新造成误报。
            if (guard && guard.expected !== undefined) {
                const current = conv[guard.field] ?? null;
                if (current !== guard.expected && current !== (patch[guard.field] ?? null))
                    throw new ConversationConflictError();
            }
            Object.assign(conv, patch, { updatedAt: Date.now() });
            await writeFileAtomic(this.conversationPath(id), JSON.stringify(conv, null, 2));
            const meta = toMeta(conv);
            const index = await this.loadIndex();
            await this.persistIndex([...index.filter((m) => m.id !== id), meta]);
            return structuredClone(meta);
        });
    }

    async updateModelRef(id: string, modelRef: string | null, expected?: string | null) {
        return this.updateMetadata(id, { modelRef: modelRef ?? undefined }, false, { field: 'modelRef', expected });
    }

    // 提供方改名或移除模型时同步历史引用，保持原有会话排序，并只写一次索引。
    async reconcileModels(name: string, next?: { name: string; models: string[] }) {
        await this.queue.run(async () => {
            const index = [...(await this.loadIndex())];
            const kept = new Set(next?.models);
            let changed = false;
            for (const [i, row] of index.entries()) {
                if (!row.modelRef?.startsWith(name + '/')) continue;
                const id = row.modelRef.slice(name.length + 1);
                const ref = next && kept.has(id) ? next.name + '/' + id : undefined;
                if (ref === row.modelRef) continue;
                const conv = await this.get(row.id);
                if (!conv) continue;
                conv.modelRef = ref;
                await writeFileAtomic(this.conversationPath(row.id), JSON.stringify(conv, null, 2));
                index[i] = toMeta(conv);
                changed = true;
            }
            if (changed) await this.persistIndex(index);
        });
    }

    /** 移动会话到项目，传 null 表示移出到「未分组」。 */
    async updateProjectId(
        id: string,
        projectId: string | null,
        expected?: string | null
    ): Promise<ConversationMeta | null> {
        return this.updateMetadata(id, { projectId: projectId || undefined }, false, { field: 'projectId', expected });
    }

    /** 设置会话级风格覆盖，传 null 表示跟随全局默认。 */
    async updatePersonaId(
        id: string,
        personaId: string | null,
        expected?: string | null
    ): Promise<ConversationMeta | null> {
        return this.updateMetadata(id, { personaId: personaId || undefined }, false, { field: 'personaId', expected });
    }

    /** 改名并可启用标题锁。会话不存在或标题为空时返回 null。 */
    async updateTitle(
        id: string,
        title: string,
        opts?: { auto?: boolean; onlyIfUnlocked?: boolean; expected?: string }
    ): Promise<ConversationMeta | null> {
        const next = title.trim();
        if (!next) return null;
        return this.updateMetadata(
            id,
            opts?.auto ? { title: next, titleAuto: true } : { title: next },
            opts?.onlyIfUnlocked,
            { field: 'title', expected: opts?.expected }
        );
    }

    /**
     * 回滚：删除指定消息（含该条）及其后的全部消息，返回截断后的元信息（轻量，只改单文件 + 索引）。
     * 文件回滚时只允许用户消息。先在同一写队列内校验目标，再还原文件，避免重复请求使用失效快照。
     */
    async truncateFrom(
        id: string,
        messageId: string,
        restoreFiles?: Parameters<IConversationService['truncateFrom']>[2]
    ): Promise<ConversationMeta | null> {
        if (!isValidConversationId(id)) return null;
        return this.queue.run(async () => {
            const conv = await this.get(id);
            if (!conv) return null;
            const idx = conv.messages.findIndex((m) => m.id === messageId);
            if (idx < 0) return null;
            if (restoreFiles) {
                if (conv.messages[idx].role !== 'user') return null;
                const turns = conv.messages.filter((m) => m.role === 'user').map((m) => m.id);
                // 重复用户标识无法唯一定位文件快照，禁止跨轮误还原。
                if (new Set(turns).size !== turns.length) return null;
                await restoreFiles(turns.slice(turns.indexOf(messageId)));
            }
            conv.messages = conv.messages.slice(0, idx);
            // 保留边界已被回滚时，不能再让下一轮复用原摘要。
            if (conv.compaction && !conv.messages.some((m) => m.id === conv.compaction?.boundaryMessageId))
                delete conv.compaction;
            // 已撤销轮次的审批上下文不能遗留在会话或导出包中。
            if (
                conv.approvalTurn &&
                !conv.messages.some((m) => m.role === 'user' && m.id === conv.approvalTurn?.turnId)
            )
                delete conv.approvalTurn;
            conv.updatedAt = Date.now();
            await writeFileAtomic(this.conversationPath(id), JSON.stringify(conv, null, 2));
            const meta = toMeta(conv);
            const index = await this.loadIndex();
            await this.persistIndex([...index.filter((m) => m.id !== id), meta]);
            await this.appendHistory({
                time: dayjs().toISOString(),
                event: 'save',
                id,
                title: conv.title,
                createdAt: conv.createdAt,
                updatedAt: conv.updatedAt,
                messageCount: conv.messages.length
            });
            return structuredClone(meta);
        });
    }

    /**
     * 写入/更新会话的上下文压缩检查点（轻量：只改单文件的 compaction 字段，不动 messages、不改索引、不改 updatedAt——
     * 压缩是内部重建状态，不应把会话顶到侧栏最前）。比较摘要开始时的历史和检查点，防止较慢的摘要覆盖较新的状态。
     */
    async updateCompaction(
        id: string,
        checkpoint: CompactionCheckpoint,
        commit?: Parameters<IConversationService['updateCompaction']>[2]
    ): Promise<boolean> {
        if (!isValidConversationId(id)) return false;
        // 检查点和乐观并发预期必须来自同一次提交快照，不能在等待期间变化。
        checkpoint = structuredClone(checkpoint);
        commit = structuredClone(commit);
        return this.queue.run(async () => {
            const conv = await this.get(id);
            if (!conv) return false;
            if (commit) {
                const { expected, manualMarker } = commit;
                if (
                    !isDeepStrictEqual(conv.compaction, expected.compaction) ||
                    !isDeepStrictEqual(conv.messages, expected.messages) ||
                    !conv.messages.some(
                        (message) => message.id === checkpoint.boundaryMessageId && message.role === 'user'
                    )
                ) {
                    return false;
                }
                // 标记和检查点一次提交，避免回滚后因单独追加标记而把已删除的消息写回来。
                const target =
                    manualMarker && [...conv.messages].reverse().find((message) => message.role === 'assistant');
                if (target) {
                    const metadata = target.metadata && typeof target.metadata === 'object' ? target.metadata : {};
                    target.metadata = { ...metadata, manualCompaction: manualMarker };
                }
            }
            conv.compaction = checkpoint;
            await writeFileAtomic(this.conversationPath(id), JSON.stringify(conv, null, 2));
            return true;
        });
    }

    /**
     * 项目删除时的批量处置：把该项目下所有会话复位为「未分组」（reassign）或整批删除（cascade）。
     * 返回受影响的会话 id 列表。
     */
    async handleProjectRemoval(
        projectId: string,
        cascade: boolean,
        guard?: Parameters<IConversationService['handleProjectRemoval']>[2]
    ): Promise<string[]> {
        if (!projectId) return [];
        return this.queue.run(async () => {
            // 缓存生成后可能有其他写入者提交会话，级联前按磁盘重新核对归属。
            const index = await this.rebuildIndex(this.indexCache ?? []);
            this.indexCache = index;
            const affected = index.filter((m) => m.projectId === projectId).map((m) => m.id);
            if (affected.length === 0) return [];
            // 移出项目和级联删除共用写队列内的成员快照，防止运行中的会话被部分改写。
            const apply = async () => {
                if (cascade) {
                    await Promise.all(
                        affected.flatMap((id) => [
                            fs.rm(this.conversationPath(id), { force: true }),
                            fs.rm(this.uploadsPath(id), { recursive: true, force: true }),
                            getTaskStore().delete(id)
                        ])
                    );
                    await this.persistIndex(index.filter((m) => m.projectId !== projectId));
                    return;
                }
                // 缺正文的缓存项仍参与项目清理保护，但不能重新写入可见索引。
                const missing = new Set<string>();
                for (const id of affected) {
                    const conv = await this.get(id);
                    if (!conv) {
                        missing.add(id);
                        continue;
                    }
                    conv.projectId = undefined;
                    await writeFileAtomic(this.conversationPath(id), JSON.stringify(conv, null, 2));
                }
                const next = index
                    .filter((m) => !missing.has(m.id))
                    .map((m) => (m.projectId === projectId ? { ...m, projectId: undefined } : m));
                await this.persistIndex(next);
            };
            if (guard) await guard(affected, apply);
            else await apply();
            return affected;
        });
    }

    /** 删除单个会话（幂等：不存在也不报错） */
    async delete(id: string): Promise<void> {
        if (!isValidConversationId(id)) return;
        await this.queue.run(async () => {
            const index = await this.loadIndex();
            await fs.rm(this.conversationPath(id), { force: true });
            await fs.rm(this.uploadsPath(id), { recursive: true, force: true });
            await getTaskStore().delete(id);
            await this.persistIndex(index.filter((m) => m.id !== id));
            await this.appendHistory({ time: dayjs().toISOString(), event: 'delete', id });
        });
    }

    /** 清空全部会话，返回清除数量 */
    async clear(beforeRemove?: (ids: readonly string[]) => Promise<void>): Promise<number> {
        return this.queue.run(async () => {
            // 损坏正文无法重建元信息。清空按会话文件名收集，排除索引、隐藏状态文件、目录和链接。
            const files = await fs.readdir(this.dir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
                if (error.code === 'ENOENT') return [];
                throw error;
            });
            const ids = new Set((this.indexCache ?? []).map((m) => m.id));
            for (const file of files) {
                if (!file.name.endsWith('.json')) continue;
                const id = file.name.slice(0, -5);
                if (!isValidConversationId(id)) continue;
                if (file.isFile()) ids.add(id);
                else ids.delete(id); // 缓存建立后正文也可能被替换为目录或链接。
            }
            const snapshot = [...ids];
            await beforeRemove?.([...snapshot]);
            await Promise.all(
                snapshot.flatMap((id) => [
                    fs.rm(this.conversationPath(id), { force: true }),
                    fs.rm(this.uploadsPath(id), { recursive: true, force: true }),
                    getTaskStore().delete(id)
                ])
            );
            await this.persistIndex([]);
            await this.appendHistory({ time: dayjs().toISOString(), event: 'clear' });
            return snapshot.length;
        });
    }

    /** 导出单个会话全量（不含附件二进制，仅会话 JSON）。不存在返回 null。 */
    async exportOne(id: string): Promise<SavedConversation | null> {
        return this.get(id);
    }

    /** 导出全部会话为一个数组（按最近更新倒序）。供「导出全部」下载。 */
    async exportAll(): Promise<ConversationExport> {
        // 在同一写队列中读取索引和正文，避免并发删除导致备份缺项。磁盘上已缺失的文件单独计数。
        return this.queue.run(async () => {
            const metas = sortMetas(await this.loadIndex());
            const conversations: SavedConversation[] = [];
            // 逐个读取会长时间阻塞后续保存。限制同时打开的文件数，按索引顺序收集，失败也等本批读完再释放队列。
            const batchSize = 8;
            for (let offset = 0; offset < metas.length; offset += batchSize) {
                const batch = metas.slice(offset, offset + batchSize);
                const results = await Promise.allSettled(batch.map(({ id }) => this.get(id)));
                for (const result of results) {
                    if (result.status === 'rejected') throw result.reason;
                    if (result.value) conversations.push(result.value);
                }
            }
            return {
                version: CURRENT_VERSION,
                exportedAt: Date.now(),
                conversations,
                skipped: metas.length - conversations.length
            };
        });
    }

    /**
     * 导入会话：对每条做形状校验，id 与现有冲突（或非法）则重新生成 uuid，逐条写入。
     * 返回导入成功数与 id 重映射（旧 id → 新 id，仅冲突时出现）。
     */
    async importMany(
        conversations: unknown
    ): Promise<{ imported: number; remapped: Record<string, string>; mappings?: Array<{ from: string; to: string }> }> {
        const list = Array.isArray(conversations) ? conversations : [];
        // 先检查整批新版问题，再走共用写队列；避免坏配对导致部分导入，不增加专用保存通道。
        const validated = list
            .map(normalizeImported)
            .filter((conv) => conv !== null)
            .map((conv) => snapshotPersistedData(conv));
        for (const conv of validated) validateQuestionMessages(conv.messages);
        const remapped: Record<string, string> = Object.create(null);
        const mappings: Array<{ from: string; to: string }> = [];
        let imported = 0;
        for (const conv of validated) {
            const saved = await this.saveQueued(conv.id, conv, 'import');
            mappings.push({ from: conv.id, to: saved.id });
            if (saved.id !== conv.id) remapped[conv.id] = saved.id;
            imported++;
        }
        // 兼容原映射，重复源 ID 的批次额外返回逐条对应关系。
        return new Set(mappings.map((m) => m.from)).size < imported
            ? { imported, remapped, mappings }
            : { imported, remapped };
    }
}

function normalizeCompaction(raw: unknown): CompactionCheckpoint | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const value = raw as Partial<CompactionCheckpoint>;
    if (
        typeof value.summary !== 'string' ||
        typeof value.boundaryMessageId !== 'string' ||
        typeof value.createdAt !== 'number' ||
        !Number.isFinite(value.createdAt) ||
        typeof value.summarizedCount !== 'number' ||
        !Number.isFinite(value.summarizedCount)
    ) {
        return undefined;
    }
    return {
        summary: value.summary,
        boundaryMessageId: value.boundaryMessageId,
        createdAt: value.createdAt,
        summarizedCount: value.summarizedCount,
        tokensBefore:
            typeof value.tokensBefore === 'number' && Number.isFinite(value.tokensBefore)
                ? value.tokensBefore
                : undefined
    };
}

/** 校验并规整一条导入的会话；形状不合法返回 null（整条跳过，不中断整体导入）。 */
function normalizeImported(raw: unknown): SavedConversation | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Partial<SavedConversation>;
    if (typeof o.id !== 'string' || typeof o.title !== 'string') return null;
    if (!Array.isArray(o.messages)) return null;
    return {
        version: CURRENT_VERSION,
        id: o.id,
        title: o.title,
        titleAuto: typeof o.titleAuto === 'boolean' ? o.titleAuto : undefined,
        projectId: typeof o.projectId === 'string' ? o.projectId : undefined,
        personaId: typeof o.personaId === 'string' && o.personaId ? o.personaId : undefined,
        modelRef: typeof o.modelRef === 'string' && o.modelRef.includes('/') ? o.modelRef : undefined,
        origin: o.origin,
        createdAt: typeof o.createdAt === 'number' ? o.createdAt : Date.now(),
        updatedAt: typeof o.updatedAt === 'number' ? o.updatedAt : Date.now(),
        messages: o.messages as StoredMessage[],
        compaction: normalizeCompaction(o.compaction),
        roots: Array.isArray(o.roots) ? (o.roots as ProjectRoot[]) : undefined
    };
}

let store: ConversationStore | null = null;

/** 获取会话服务单例（对外类型是契约接口，隐藏仓储实现）。 */
export function createConversationStore(dir: string = resolveSessionsDir()): IConversationService {
    return new ConversationStore(dir);
}

export function getConversationStore(): IConversationService {
    if (!store) store = new ConversationStore();
    return store;
}
