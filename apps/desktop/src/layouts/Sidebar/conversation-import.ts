// 单会话导出是对象，全量导出是带 conversations 的包。统一为数组，逐条校验交给后端。
export function parseConversationImport(text: string): unknown[] {
    const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (Array.isArray(data)) return data;
    if (!data || typeof data !== 'object') return [];
    if ('conversations' in data) return Array.isArray(data.conversations) ? data.conversations : [];
    return 'id' in data && 'title' in data && 'messages' in data ? [data] : [];
}
