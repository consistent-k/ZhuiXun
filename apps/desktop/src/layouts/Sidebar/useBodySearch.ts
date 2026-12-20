import type { ConversationSearchHit } from '@zhuixun/shared';
import { useEffect, useState, useMemo } from 'react';

import { SUCCESS_CODE } from '@/constant/code';
import { searchConversationsApi } from '@/services/conversation';

const empty = new Map<string, ConversationSearchHit>();
export function useBodySearch(text: string) {
    const term = text.trim();
    const request = useMemo(() => ({ term }), [term]);
    const enabled = term.length > 0 && term.length <= 256;
    const [result, setResult] = useState<{
        request: typeof request;
        hits: Map<string, ConversationSearchHit>;
        notice: string;
    }>();
    useEffect(() => {
        if (!enabled) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const response = await searchConversationsApi(term, controller.signal);
                if (controller.signal.aborted) return;
                if (response.code !== SUCCESS_CODE || !response.data) throw Error();
                const { hits, skipped } = response.data;
                setResult({
                    request,
                    hits: new Map(hits.map((hit) => [hit.id, hit])),
                    notice: skipped ? `${skipped} 个会话未能读取` : ''
                });
            } catch {
                if (!controller.signal.aborted)
                    setResult({ request, hits: empty, notice: '正文搜索失败，仅显示标题匹配' });
            }
        }, 250);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [enabled, term, request]);
    // 输入变化和 effect 清理之间也不能让旧关键词的唯一命中响应回车。
    const current = enabled && result?.request === request ? result : undefined;
    return {
        hits: current?.hits ?? empty,
        busy: enabled && !current,
        notice: term.length > 256 ? '超过 256 字，仅匹配标题' : (current?.notice ?? '')
    };
}
