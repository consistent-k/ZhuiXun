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
    origin?: ConversationOrigin;
    createdAt: number;
    updatedAt: number;
}
