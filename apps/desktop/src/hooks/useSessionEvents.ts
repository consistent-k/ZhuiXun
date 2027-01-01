import { subscribeSessionEvents } from '@/services';
import { useChatStore, hasUnconfirmedHistory } from '@/stores/chatStore';
import { useSessionRuntimeStore } from '@/stores/sessionRuntimeStore';
import type { SessionEvent } from '@/types/session';

import { useEventSubscription } from './useEventSubscription';

export function useSessionEvents(
    onEvent: (event: SessionEvent) => void,
    refreshConversations: () => void,
    refreshHistory: (id: string) => void
): void {
    useEventSubscription(subscribeSessionEvents, onEvent, (reconnected) => {
        const runtime = useSessionRuntimeStore.getState();
        void runtime.refreshJobs();
        // 三类事件共用一条连接，只补一次断线期间的状态，不重放通知或重复首读。
        if (!reconnected) return;
        refreshConversations();
        const { currentConversationId: id, conversations, compactingById, rewindingIds } = useChatStore.getState();
        const known = new Set(Object.keys(runtime.goals));
        if (id && conversations.some((row) => row.id === id)) {
            known.add(id);
            if (!compactingById[id] && !rewindingIds.has(id) && !hasUnconfirmedHistory(id)) refreshHistory(id);
        }
        for (const sessionId of known)
            void runtime.loadGoal(sessionId).catch(() => {
                /* 查询失败时保留原镜像 */
            });
    });
}
