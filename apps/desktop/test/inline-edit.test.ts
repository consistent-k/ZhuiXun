import { it, expect, vi } from 'vitest';

import { hasUnsavedChatWork, useChatStore } from '@/stores/chatStore';
import { editableAnswerId, useInlineEditStore } from '@/stores/inlineEditStore';

vi.mock('@/services', () => ({}));
const draft = { conversationId: 'a', messageId: 'q1', answerId: 'a1', original: '原文', text: '原文' };
it('原地修改稿切换会话后仍保护退出，取消与删除后清理', () => {
    const store = useInlineEditStore.getState();
    store.start(draft);
    expect(hasUnsavedChatWork()).toBe(false);
    store.update(draft, '修改');
    useChatStore.setState({ currentConversationId: 'b' });
    expect(hasUnsavedChatWork()).toBe(true);
    store.start({ ...draft, conversationId: 'b' });
    useChatStore.setState({ currentConversationId: 'a' });
    const edited = useInlineEditStore.getState().edits.find((e) => e.conversationId === 'a')!;
    expect(edited.text).toBe('修改');
    store.close(draft);
    expect(hasUnsavedChatWork()).toBe(true);
    store.close(edited);
    expect(hasUnsavedChatWork()).toBe(false);
    store.prune('b');
    expect(useInlineEditStore.getState().edits).toHaveLength(0);
});
it('另发问题、重新生成和回滚后不再用原回复编号重发', () => {
    const reply = { role: 'assistant', id: 'a1', parts: [{ type: 'text', text: '回答' }] } as const;
    const last = { ...reply, parts: [...reply.parts] };
    expect(editableAnswerId(draft, last)).toBe('a1');
    expect(editableAnswerId(draft)).toBeUndefined();
    expect(editableAnswerId(draft, { ...last, id: 'a2' })).toBeUndefined();
    const store = useInlineEditStore.getState();
    store.start({ ...draft, text: '修改' });
    store.prune('a', [{ id: 'q1' }]);
    expect(hasUnsavedChatWork()).toBe(true);
    store.prune('a', []);
    expect(hasUnsavedChatWork()).toBe(false);
});
