import type { ConversationMeta } from '@zhuixun/shared';

import { isValidId } from '@/platform/fs/id';

import type { SavedConversation } from './types';

export function toMeta(conv: SavedConversation): ConversationMeta {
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
export function sortMetas(metas: ConversationMeta[]): ConversationMeta[] {
    return [...metas].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function isConversationMeta(value: unknown): value is ConversationMeta {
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
 * 仅允许安全字符的 id：id 会拼进文件名，必须杜绝路径穿越（如 `../`）。
 * 前端用 `crypto.randomUUID()` 生成，形如 uuid；这里放宽到字母数字下划线连字符。
 */
export function isValidConversationId(id: string): boolean {
    // 会话文件与 index.json 同目录，大小写不敏感的文件系统也不能让写入覆盖索引。
    return isValidId(id) && id.toLowerCase() !== 'index';
}
