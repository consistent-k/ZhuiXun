import type { CompactionMetadata } from '@zhuixun/shared';
import { Button, Listy, type ListyRef } from 'antd';
import { FileSearch, ListOrdered, Pencil } from 'lucide-react';
import { useCallback, type ReactNode, type Ref } from 'react';

import { useChatStore } from '@/stores';
import { useComposerDraftStore } from '@/stores/composerDraftStore';

import { useChatMessages, useChatRun } from '../chat-context';
import { messageRow } from '../ChatTranscript/history';
import { mountHighlight } from '../ChatTranscript/search-highlight';
import { CompactionDivider } from '../CompactionDivider';
import { MessageRow } from '../MessageItem';

import useStyles from './styles';

const starters = [
    {
        label: '整理资料',
        detail: '提取结论与依据',
        icon: <FileSearch />,
        text: '请从以下资料中提取关键结论，列出依据和仍需核实的信息。\n'
    },
    {
        label: '制定计划',
        detail: '拆解步骤与优先级',
        icon: <ListOrdered />,
        text: '请帮我把这个目标拆成可执行的步骤，标出优先级和第一步。我的目标是：'
    },
    {
        label: '润色文字',
        detail: '让表达更简洁自然',
        icon: <Pencil />,
        text: '请保留原意，把下面这段话改得简洁、自然。\n'
    }
];

function ConversationStarters() {
    const id = useChatStore((state) => state.currentConversationId);
    const insert = (text: string) => {
        if (!id) return;
        // 示例只填入草稿，保留用户已经写好的内容和附件。
        useComposerDraftStore.getState().update(id, (draft) => ({
            ...draft,
            text: draft.text ? draft.text + '\n' + text : text
        }));
        document.querySelector<HTMLTextAreaElement>('#chat-composer textarea')?.focus();
    };
    return (
        <div className="chat-starters" role="group" aria-label="插入任务示例">
            {starters.map(({ label, detail, icon, text }) => (
                <Button key={label} aria-label={label} disabled={!id} onClick={() => insert(text)}>
                    <span className="starter-icon">{icon}</span>
                    <span className="starter-copy">
                        {label}
                        <span>{detail}</span>
                    </span>
                </Button>
            ))}
        </div>
    );
}

export function MessageList({
    height,
    listRef,
    location,
    prompts,
    turns,
    children
}: {
    height: number;
    listRef: Ref<ListyRef>;
    location?: { id: string; query: string };
    prompts: number[];
    turns: number[];
    children: ReactNode;
}) {
    const { styles, cx } = useStyles();
    const messages = useChatMessages();
    const query = location?.query;
    const mark = useCallback(
        (row: HTMLDivElement | null) => (row && query ? mountHighlight(row, query) : undefined),
        [query]
    );
    const { loading: isStreaming, error, pendingInteractionCount } = useChatRun();

    if (messages.length === 0 && !error) {
        return (
            <section className={cx('message-list-placeholder', styles.toString())} aria-labelledby="chat-welcome">
                <svg
                    className="welcome-compass"
                    viewBox="0 0 64 64"
                    fill="none"
                    stroke="currentColor"
                    aria-hidden="true"
                >
                    <circle cx="32" cy="32" r="28" strokeWidth="1.5" />
                    <path d="M32 9v4m0 38v4M9 32h4m38 0h4" strokeWidth="2" strokeLinecap="round" />
                    <path d="M45 19 36 36 19 45 28 28Z" strokeWidth="2" strokeLinejoin="round" />
                    <path d="M45 19 36 36 28 28Z" fill="currentColor" />
                </svg>
                <h1 id="chat-welcome">沿着自己的路追寻</h1>
                <ConversationStarters />
            </section>
        );
    }

    if (!messages.length)
        return (
            <MessageRow
                message={{ id: 'reply-error', role: 'assistant', parts: [] }}
                isLast
                error={error ?? undefined}
                busy={false}
            />
        );
    if (!height) return null;
    return (
        <Listy
            ref={listRef}
            virtual
            height={height}
            items={messages}
            rowKey="id"
            className={cx('message-list', styles.toString())}
            rowHoverable={false}
            styles={{ item: { padding: 0, border: 0 } }}
            itemRender={(message, i) => {
                const { turnId, endsTurn, isLast, request, lastReply } = messageRow(messages, i, prompts[turns[i]]);
                const streaming = isStreaming && isLast && message.role === 'assistant';
                // 本轮若触发过上下文压缩，metadata.compaction 存在：在该消息前渲染「上下文已压缩」分隔条
                const meta = message.metadata as CompactionMetadata | undefined;
                const compaction = meta?.compaction;
                // /compact 手动压缩：标记挂在压缩时最后一条回复上，分隔条渲染在其之后
                const manualCompaction = meta?.manualCompaction;
                return (
                    <div
                        ref={location?.id === message.id ? mark : undefined}
                        className={
                            location?.id === message.id ? 'chat-transcript-inner search-hit' : 'chat-transcript-inner'
                        }
                        data-row-id={message.id}
                        data-turn={turns[i]}
                        data-first={i === 0}
                    >
                        {compaction && <CompactionDivider marker={compaction} />}
                        <MessageRow
                            message={message}
                            endsTurn={endsTurn}
                            searchTerm={location?.id === message.id ? location.query : undefined}
                            turnId={turnId}
                            request={request}
                            lastReply={lastReply}
                            streaming={streaming}
                            isLast={isLast}
                            error={isLast && !isStreaming ? (error ?? undefined) : undefined}
                            // 停止提示的按钮只在最后一条上出现，其余行固定 false，避免 status 变化让历史行重渲染
                            busy={isLast && (isStreaming || pendingInteractionCount > 0)}
                        />
                        {manualCompaction && <CompactionDivider marker={manualCompaction} manual />}
                        {isLast && error && !isStreaming && message.role !== 'assistant' && (
                            <MessageRow
                                message={{ id: 'reply-error', role: 'assistant', parts: [] }}
                                isLast
                                error={error}
                                busy={pendingInteractionCount > 0}
                            />
                        )}
                        {isLast && children}
                    </div>
                );
            }}
        />
    );
}
