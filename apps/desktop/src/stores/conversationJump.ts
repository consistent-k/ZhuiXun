import { create } from 'zustand';

/** 仅在侧栏和目标会话间传递一次，不把搜索内容写入 URL 或持久化存储。 */
export interface ConversationJump {
    id: string;
    query: string;
    messageId: string;
}
export const useConversationJump = create<{ target?: ConversationJump }>(() => ({}));
