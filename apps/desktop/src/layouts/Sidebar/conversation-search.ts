import type { ConversationLite } from './conversation-groups';

export function conversationPattern(text: string) {
    const query = text.trim();
    // 超长粘贴会超出 V8 正则编译上限，不能截断后把前缀误当成唯一匹配。
    if (query.length > 4096) return /(?!)/;
    return query ? new RegExp('(' + query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'iu') : null;
}

export function searchGroups<T extends { items: ConversationLite[] }>(
    groups: T[],
    pattern: RegExp | null,
    bodyHits?: ReadonlyMap<string, unknown>
) {
    if (!pattern) return groups;
    return groups
        .map((group) => ({
            ...group,
            items: group.items.filter((item) => pattern.test(item.title) || bodyHits?.has(item.id))
        }))
        .filter((group) => group.items.length > 0);
}
