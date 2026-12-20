import { App, Button, Input } from 'antd';
import { useRef } from 'react';

import { replyErrorHint } from '@/chat/replyError';
import { useChatStore } from '@/stores';
import { chatRegistry } from '@/stores/chatRegistry';

import { useChatActions, useChatRun } from '../chat-context';

export function InlineEdit({
    text,
    setText,
    conversationId,
    answerId,
    close
}: {
    text: string;
    setText: (text: string) => void;
    conversationId: string;
    answerId?: string;
    close: () => void;
}) {
    const { loading, pendingInteractionCount } = useChatRun();
    const { send } = useChatActions();
    const { message } = App.useApp();
    const lock = useRef(false);
    const invalid = !text.trim() || text.trim().startsWith('/') || loading || !!pendingInteractionCount;
    async function submit() {
        if (lock.current || invalid || useChatStore.getState().currentConversationId !== conversationId) return;
        lock.current = true;
        try {
            if (answerId) {
                const chat = chatRegistry.acquire(conversationId);
                const ok = await chatRegistry.replaceReply(chat, answerId, text);
                if (!ok) {
                    // 原问题已恢复，底部通用重试会重发原文。保留编辑框，让用户直接重发修改稿。
                    const hint = replyErrorHint(chat.error?.message);
                    if (chat.error && chat.messages.at(-1)?.id === answerId) chat.clearError();
                    message.warning(hint || '未替换原回答，修改的文字仍可编辑');
                    return;
                }
            } else {
                void send(text.trim());
            }
            close();
        } catch {
            message.error('重发失败，请重试');
        } finally {
            lock.current = false;
        }
    }
    return (
        <div className="reply-edit">
            <Input.TextArea
                autoFocus
                aria-label="编辑问题"
                autoSize={{ minRows: 2, maxRows: 9 }}
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={loading}
                onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Escape') {
                        e.stopPropagation();
                        close();
                    }
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        void submit();
                    }
                }}
            />
            <div className="reply-edit-controls">
                <span>
                    {text.trim().startsWith('/')
                        ? '命令请使用底部输入框'
                        : answerId
                          ? '原问答将保留在历史版本中'
                          : '作为新问题发送，保留后续对话'}
                </span>
                <Button size="small" type="text" onClick={close}>
                    取消
                </Button>
                <Button size="small" type="primary" disabled={invalid} onClick={() => void submit()}>
                    {answerId ? '保存并重发' : '作为新问题发送'}
                </Button>
            </div>
        </div>
    );
}
