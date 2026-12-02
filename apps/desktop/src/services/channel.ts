import type {
    ChannelItem,
    ChannelMessageEvent,
    ChannelStatus,
    ChannelsSettings,
    QrStartResult,
    QrStatusResult
} from '@zhuixun/shared';

import request, { type BaseResponse } from '@/utils/request';
import { subscribeJsonEvents } from '@/utils/request/events';

export type {
    ChannelItem,
    ChannelMessageEvent,
    ChannelStatus,
    ChannelsSettings,
    QrStartResult,
    QrStatusResult
} from '@zhuixun/shared';

/** 渠道列表 + 运行状态 */
export function fetchChannelsApi(): Promise<BaseResponse<ChannelItem[]>> {
    return request.get('/api/channels');
}

/** 启动渠道监听 */
export function startChannelApi(id: string): Promise<BaseResponse<{ ok: boolean; status: ChannelStatus }>> {
    return request.post(`/api/channels/${encodeURIComponent(id)}/start`);
}

/** 停止渠道监听 */
export function stopChannelApi(id: string): Promise<BaseResponse<{ ok: boolean }>> {
    return request.post(`/api/channels/${encodeURIComponent(id)}/stop`);
}

/** 表单绑定（Telegram: {token}；微信: {baseUrl, token}） */
export function bindChannelApi(
    id: string,
    payload: Record<string, string>
): Promise<BaseResponse<{ ok: boolean; info: string[] }>> {
    return request.post(`/api/channels/${encodeURIComponent(id)}/bind`, { data: payload });
}

/** 解绑渠道 */
export function unbindChannelApi(id: string): Promise<BaseResponse<{ ok: boolean; info: string[] }>> {
    return request.post(`/api/channels/${encodeURIComponent(id)}/unbind`);
}

/** 发起扫码绑定（微信），返回二维码内容供前端渲染二维码图 */
export function startChannelQrApi(id: string): Promise<BaseResponse<QrStartResult>> {
    return request.post(`/api/channels/${encodeURIComponent(id)}/bind/qr`);
}

/** 轮询扫码结果（长轮询，单次；前端反复调用直到 connected 或过期） */
export function pollChannelQrApi(id: string, sessionKey: string): Promise<BaseResponse<QrStatusResult>> {
    return request.get(`/api/channels/${encodeURIComponent(id)}/bind/status`, {
        params: { sessionKey },
        hideError: true
    });
}

/** 读取渠道配置段 */
export function fetchChannelsSettingsApi(): Promise<BaseResponse<ChannelsSettings>> {
    return request.get('/api/channels/settings');
}

/** 更新渠道配置段（改动需重启后端重新注册渠道方生效） */
export function updateChannelsSettingsApi(patch: ChannelsSettings): Promise<BaseResponse<ChannelsSettings>> {
    return request.put('/api/channels/settings', { data: patch });
}

/**
 * 订阅渠道消息事件 SSE。返回取消订阅函数。
 *
 * 默认用原生 `EventSource`：它是浏览器/WebView 原生 SSE 通道、逐条下发且自带重连，
 * 优于手动实现的 fetch 流解析。仅当配置了 auth token 时回退到 fetch（EventSource 无法附带自定义鉴权头）。
 */
export function subscribeChannelEvents(
    onEvent: (event: ChannelMessageEvent) => void,
    onError?: (err: unknown) => void
): () => void {
    return subscribeJsonEvents('/api/channels/events', 'channel', onEvent, onError);
}
