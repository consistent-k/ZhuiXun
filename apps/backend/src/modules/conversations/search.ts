import type { ConversationSearchHit } from '@zhuixun/shared';

import type { IConversationService } from './store';

/** 按索引顺序逐个读取，避免同时加载所有会话及附件。只返回最新命中，不搜索工具参数或推理。 */
export async function searchConversationBodies(
    store: Pick<IConversationService, 'list' | 'get'>,
    query: string,
    signal: AbortSignal
) {
    const hits: ConversationSearchHit[] = [];
    let skipped = 0;
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
    for (const { id } of await store.list()) {
        if (signal.aborted) break;
        if (hits.length >= 200) return { hits, skipped, truncated: true };
        try {
            const conv = await store.get(id);
            if (!conv) continue;
            for (let i = conv.messages.length - 1; i >= 0; i--) {
                if (signal.aborted) break;
                const msg = conv.messages[i];
                if (msg.role !== 'user' && msg.role !== 'assistant') continue;
                const text = msg.parts?.length
                    ? msg.parts
                          .flatMap((part) => {
                              if (!part || typeof part !== 'object') return [];
                              if (
                                  'type' in part &&
                                  part.type === 'text' &&
                                  'text' in part &&
                                  typeof part.text === 'string'
                              )
                                  return [part.text];
                              if (
                                  'type' in part &&
                                  part.type === 'file' &&
                                  'filename' in part &&
                                  typeof part.filename === 'string'
                              )
                                  return [part.filename];
                              return [];
                          })
                          .join('\n')
                    : msg.content;
                const index = text.search(pattern);
                if (index < 0) continue;
                const start = Math.max(0, index - 12),
                    end = Math.min(text.length, index + query.length + 26);
                hits.push({
                    id,
                    messageId: msg.id,
                    snippet:
                        (start ? '…' : '') +
                        text.slice(start, end).replace(/\s+/g, ' ') +
                        (end < text.length ? '…' : '')
                });
                break;
            }
        } catch {
            skipped++;
        }
    }
    return { hits, skipped };
}
