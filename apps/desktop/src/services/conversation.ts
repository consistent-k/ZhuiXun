import type {
    ConversationExportPackage,
    ConversationSearchHit,
    RewindPreview,
    ConversationMeta,
    ConversationSaveResult
} from '@zhuixun/shared';

import type { Message } from '@/types/chat';
import request, { API_BASE_URL, authHeaders, type BaseResponse } from '@/utils/request';

export type { ConversationMeta, ConversationOrigin } from '@zhuixun/shared';

/** 会话全量（含消息与序列化版本） */
export interface SavedConversation extends ConversationMeta {
    version: number;
    messages: Message[];
}

/** upsert 入参（updatedAt 由后端赋值，不传） */
export interface ConversationUpsertInput {
    baseMessageIds?: string[];
    title: string;
    projectId?: string;
    personaId?: string;
    /** 仅记录手动选择的提供方/模型，缺省时随全局默认变化。 */
    modelRef?: string;
    createdAt: number;
    messages: Message[];
}

export function searchConversationsApi(
    query: string,
    signal: AbortSignal
): Promise<BaseResponse<{ hits: ConversationSearchHit[]; skipped: number }>> {
    return request.post('/api/conversations/search', { data: { query }, signal, hideError: true });
}

/** 拉取会话列表（仅元信息） */
export function fetchConversationsApi(): Promise<BaseResponse<ConversationMeta[]>> {
    return request.get('/api/conversations', { hideError: true });
}

/**
 * 拉取单个会话全量（含消息）。
 * @param id 会话 id
 * @param hideError 隐藏全局错误提示（用于探测性拉取，如失效深链的兜底，避免误弹 toast）
 */
export function fetchConversationApi(
    id: string,
    hideError?: boolean,
    signal?: AbortSignal
): Promise<BaseResponse<SavedConversation>> {
    // 旧数据可能与历史或全量导出路径同名，单条导出接口返回相同的会话正文。
    const suffix = id === 'history' || id === 'export' ? '/export' : '';
    return request.get(`/api/conversations/${id}${suffix}`, { hideError, signal });
}

/**
 * 幂等 upsert 整个会话（新建与保存均走这里）。
 * @param hideError 隐藏全局错误提示（用于后台建会话，失败会由后续保存补建）
 */
export function saveConversationApi(
    id: string,
    input: ConversationUpsertInput,
    hideError?: boolean
): Promise<BaseResponse<ConversationSaveResult<Message>>> {
    return request.put(`/api/conversations/${id}`, { data: input, hideError });
}

/** 删除单个会话 */
export function deleteConversationApi(id: string): Promise<BaseResponse<{ id: string }>> {
    return request.delete(`/api/conversations/${id}`);
}

/** 重命名会话（轻量 PATCH：仅改标题，不传 messages；后端置标题锁，不被整单写穿或 AI 标题覆盖） */
export function renameConversationApi(
    id: string,
    title: string,
    expected?: string
): Promise<BaseResponse<ConversationMeta>> {
    return request.patch(`/api/conversations/${id}/title`, { data: { title, expected } });
}

export function setConversationModelApi(
    id: string,
    modelRef: string | null,
    expected: string | null
): Promise<BaseResponse<ConversationMeta>> {
    return request.patch('/api/conversations/' + id + '/model', { data: { modelRef, expected } });
}

/** 设置/清除会话级风格覆盖；personaId 为 null 表示跟随全局默认 */
export function setConversationPersonaApi(
    id: string,
    personaId: string | null,
    expected?: string | null
): Promise<BaseResponse<ConversationMeta>> {
    return request.patch(`/api/conversations/${id}/persona`, { data: { personaId, expected } });
}

/** 清空全部会话 */
export function clearConversationsApi(): Promise<BaseResponse<{ cleared: number }>> {
    return request.delete('/api/conversations');
}

/** 回滚结果：受影响文件清单 + 截断后的会话元信息 */
export interface RewindResult {
    meta: ConversationMeta;
    files: { restored: string[]; deleted: string[]; skipped: string[] };
}

/** 回滚到指定用户消息：还原该消息所在用户轮及其后 Write/Edit 触碰的文件，并把对话截断到该消息之前 */
export function previewRewindApi(id: string, toMessageId: string): Promise<BaseResponse<RewindPreview>> {
    return request.post(`/api/conversations/${id}/rewind-preview`, { data: { toMessageId } });
}
export function rewindConversationApi(
    id: string,
    toMessageId: string,
    expectedTurns?: string[]
): Promise<BaseResponse<RewindResult>> {
    return request.post(`/api/conversations/${id}/rewind`, { data: { toMessageId, expectedTurns } });
}

/** 当前进行中的会话 id（刷新后据此恢复流式、并在侧栏标注「生成中」）；探测性请求，静默失败 */
export function fetchActiveStreamsApi(): Promise<BaseResponse<{ ids: string[] }>> {
    return request.get('/api/chat/active', { hideError: true });
}

/** 会话导出包（全部会话全量快照） */
export type ConversationExport = ConversationExportPackage<SavedConversation>;

// 从响应头读取统计信息，正文直接交给下载链接，不在主线程解析备份内容。
export async function exportConversationsApi() {
    const response = await fetch(`${API_BASE_URL}/api/conversations/export?download=1`, { headers: authHeaders() });
    const count = response.headers.get('X-Conversation-Count');
    const skipped = response.headers.get('X-Conversation-Skipped');
    if (!response.ok || !count || !skipped || !/^\d+$/.test(count) || !/^\d+$/.test(skipped)) {
        throw new Error('未取得有效的会话备份');
    }
    return { blob: await response.blob(), count: Number(count), skipped: Number(skipped) };
}

/** 导入会话（JSON 包或会话数组）；id 冲突由后端重映射为新 uuid */
export function importConversationsApi(
    conversations: unknown[]
): Promise<BaseResponse<{ imported: number; remapped: Record<string, string> }>> {
    return request.post('/api/conversations/import', { data: { conversations }, hideError: true });
}
