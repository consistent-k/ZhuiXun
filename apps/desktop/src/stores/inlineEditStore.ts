import type { UIMessage } from 'ai';
import { create } from 'zustand';

import { canReplaceReply } from '@/chat/revisions';

interface Edit {
    conversationId: string;
    messageId: string;
    answerId?: string;
    original: string;
    text: string;
}

// 编辑期间可能另发问题或重新生成。只有同一条末轮回复仍可替换时才保留原地重发。
export function editableAnswerId(edit: Edit, lastReply?: UIMessage) {
    return lastReply && lastReply.id === edit.answerId && canReplaceReply(lastReply) ? edit.answerId : undefined;
}

// 消息行可能因切换会话或搜索分页而卸载，修改稿只保存在当前窗口内存中。
export const useInlineEditStore = create<{
    edits: Edit[];
    start: (edit: Edit) => void;
    update: (edit: Edit, text: string) => void;
    close: (edit: Edit) => void;
    prune: (conversationId: string, messages?: { id: string }[]) => void;
}>((set) => ({
    edits: [],
    start: (edit) =>
        set(({ edits }) => ({
            edits: [
                ...edits.filter((e) => e.conversationId !== edit.conversationId || e.messageId !== edit.messageId),
                edit
            ]
        })),
    update: (edit, text) => set(({ edits }) => ({ edits: edits.map((e) => (e === edit ? { ...edit, text } : e)) })),
    // 异步重发完成时只关闭当时提交的版本，避免误删取消后重新打开的草稿。
    close: (edit) => set(({ edits }) => ({ edits: edits.filter((e) => e !== edit) })),
    prune: (conversationId, messages) =>
        set((state) =>
            state.edits.some((e) => e.conversationId === conversationId)
                ? {
                      edits: state.edits.filter(
                          (e) => e.conversationId !== conversationId || messages?.some((m) => m.id === e.messageId)
                      )
                  }
                : state
        )
}));
