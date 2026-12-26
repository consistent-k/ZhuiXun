/** 渠道会话的来源标记，桌面会话省略 origin。 */
export interface ConversationOrigin {
    kind: 'channel';
    channelId: string;
    channelName?: string;
    imUserId: string;
}

/** 列表和轻量写接口返回的会话元信息。 */
export interface ConversationMeta {
    id: string;
    title: string;
    /** 标题锁标志，自动生成或手动改名后置位。 */
    titleAuto?: boolean;
    /** 归属项目 id，缺省表示未分组。 */
    projectId?: string;
    /** 会话级表达风格覆盖；缺省表示跟随全局默认。 */
    personaId?: string;
    /** 仅记录手动选择的提供方/模型，缺省时随全局默认变化。 */
    modelRef?: string;
    origin?: ConversationOrigin;
    createdAt: number;
    updatedAt: number;
}

/** 整单保存遇到并发追加时，将服务端合并后的消息一并返回，普通保存仍只返回元信息。 */
export interface ConversationSaveResult<T> extends ConversationMeta {
    mergedMessages?: T[];
}

/** 导出包仅包含会话 JSON。旧版未记录索引中缺失的文件数。 */
export interface ConversationExportPackage<T> {
    version: number;
    exportedAt: number;
    conversations: T[];
    skipped?: number;
}

/** 正文搜索仅返回定位所需的消息 ID 和短摘录。 */
export interface ConversationSearchHit {
    id: string;
    messageId: string;
    snippet: string;
}

export interface RewindPreview {
    turns: string[];
    files: { restored: string[]; deleted: string[]; skipped: string[] };
}
