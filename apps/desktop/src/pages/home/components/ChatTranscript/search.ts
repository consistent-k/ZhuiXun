import type { UIMessage } from 'ai';

const cache = new WeakMap<UIMessage, string>();

/** 只索引可见正文和附件名，不把审批参数、推理或旧版本混进命中结果。 */
export function searchMessages(messages: UIMessage[], query: string) {
    const term = query.trim().toLowerCase();
    const hits: number[] = [];
    messages.forEach((message, i) => {
        if (!term) {
            if (message.role === 'user') hits.push(i);
            return;
        }
        let value = cache.get(message);
        if (value === undefined) {
            value = message.parts
                .flatMap((p) => (p.type === 'text' ? [p.text] : p.type === 'file' ? [p.filename ?? ''] : []))
                .join('\n')
                .toLowerCase();
            cache.set(message, value);
        }
        if (value.includes(term)) hits.push(i);
    });
    return hits;
}

// 命中很早的消息时只挂载相邻几轮。两端对齐用户问题，避免切开工具与审批。
export function around(messages: readonly Pick<UIMessage, 'role'>[], index: number) {
    let start = Math.max(0, index - 20);
    let end = Math.min(messages.length, index + 21);
    while (start > 0 && messages[start].role !== 'user') start--;
    while (end < messages.length && messages[end].role !== 'user') end++;
    return { start, end };
}
