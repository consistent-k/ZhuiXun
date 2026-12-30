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

export { around } from './window';
