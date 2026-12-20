/** 渠道运行时状态 */
export type ChannelStatus = 'idle' | 'starting' | 'running' | 'error';

/** 渠道列表项（GET /api/channels） */
export interface ChannelItem {
    id: string;
    name: string;
    status: ChannelStatus;
    configured: boolean;
    running: boolean;
    /** 已运行的毫秒数，未开始时为 0。 */
    uptimeMs: number;
    info: string[];
    /** 是否支持表单绑定（Telegram/微信） */
    supportsBind: boolean;
    /** 是否支持发起扫码绑定 */
    supportsQr: boolean;
}

/** 渠道消息事件（SSE /api/channels/events） */
export interface ChannelMessageEvent {
    type: 'inbound' | 'reply' | 'error';
    channelId: string;
    channelName: string;
    userId: string;
    sessionId: string;
    text: string;
    ts: number;
}

/** 渠道配置段：所有渠道均为插件，plugins 为允许加载的插件 id 列表 */
export interface ChannelsSettings {
    plugins?: string[];
}

/** 扫码发起结果 */
export interface QrStartResult {
    sessionKey: string;
    qrcodeUrl?: string;
    message: string;
}

/** 扫码轮询结果 */
export interface QrStatusResult {
    connected: boolean;
    /** 当前二维码无法再继续使用，客户端应停止轮询并提供重新获取入口。 */
    terminal?: boolean;
    accountId?: string;
    message: string;
}
