import { EditOutlined, FileSearchOutlined, OrderedListOutlined } from '@ant-design/icons';
import type { CompactionMetadata } from '@zhuixun/shared';
import type { UIMessage } from 'ai';
import { Button } from 'antd';
import { Fragment, memo } from 'react';

import { useChatStore } from '@/stores';
import { useComposerDraftStore } from '@/stores/composerDraftStore';
import { useWorkspacePanelStore } from '@/stores/workspacePanelStore';

import { useChatMessages, useChatRun } from '../chat-context';
import { rowGroups, type visibleRows } from '../ChatTranscript/history';
import { CompactionDivider } from '../CompactionDivider';
import { MessageRow } from '../MessageItem';
import { FileReference } from '../WorkspacePanel/FileReference';

import useStyles from './styles';
import { registeredFiles } from './turn-artifacts';

const starters = [
    {
        label: '整理资料',
        detail: '提取结论与依据',
        icon: <FileSearchOutlined />,
        text: '请从以下资料中提取关键结论，列出依据和仍需核实的信息。\n'
    },
    {
        label: '制定计划',
        detail: '拆解步骤与优先级',
        icon: <OrderedListOutlined />,
        text: '请帮我把这个目标拆成可执行的步骤，标出优先级和第一步。我的目标是：'
    },
    {
        label: '润色文字',
        detail: '让表达更简洁自然',
        icon: <EditOutlined />,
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

/** 只挂在该轮首条回复下，历史消息跨组渲染时避免重复展示。 */
function TurnArtifacts({ turnId }: { turnId: string }) {
    const id = useChatStore((state) => state.currentConversationId);
    const summary = useWorkspacePanelStore((state) =>
        id ? state.summaries[id]?.find((turn) => turn.turnId === turnId) : undefined
    );
    const files = registeredFiles(summary, id, turnId);
    if (!files.length) return null;
    return (
        <div className="turn-artifacts">
            {files.map((file) => (
                <FileReference delivery key={file.path} reference={file} />
            ))}
        </div>
    );
}

interface GroupProps {
    rows: ReturnType<typeof visibleRows<UIMessage>>;
    isStreaming: boolean;
    error: Error | null;
    pendingInteractionCount: number;
}

// 已加载的历史只比较消息引用。流式更新只需重建尾组的行元素，避免每个 token 重新协调全部历史。
const MessageGroup = memo(
    function MessageGroup({ rows, isStreaming, error, pendingInteractionCount }: GroupProps) {
        return rows.map(({ message, turnId, isLast, request, lastReply }) => {
            const streaming = isStreaming && isLast && message.role === 'assistant';
            // 本轮若触发过上下文压缩，metadata.compaction 存在：在该消息前渲染「上下文已压缩」分隔条
            const meta = message.metadata as CompactionMetadata | undefined;
            const compaction = meta?.compaction;
            // /compact 手动压缩：标记挂在压缩时最后一条回复上，分隔条渲染在其之后
            const manualCompaction = meta?.manualCompaction;
            return (
                <Fragment key={message.id}>
                    {compaction && <CompactionDivider marker={compaction} />}
                    <MessageRow
                        message={message}
                        turnId={turnId}
                        request={request}
                        lastReply={lastReply}
                        streaming={streaming}
                        isLast={isLast}
                        error={isLast && !isStreaming ? (error ?? undefined) : undefined}
                        // 停止提示的按钮只在最后一条上出现，其余行固定 false，避免 status 变化让历史行重渲染
                        busy={isLast && (isStreaming || pendingInteractionCount > 0)}
                    />
                    {request && turnId && <TurnArtifacts turnId={turnId} />}
                    {manualCompaction && <CompactionDivider marker={manualCompaction} manual />}
                </Fragment>
            );
        });
    },
    (before, after) =>
        before.isStreaming === after.isStreaming &&
        before.error === after.error &&
        before.pendingInteractionCount === after.pendingInteractionCount &&
        before.rows.length === after.rows.length &&
        before.rows.every((row, i) => {
            const next = after.rows[i];
            return (
                row.message === next.message &&
                row.request === next.request &&
                row.lastReply === next.lastReply &&
                row.turnId === next.turnId &&
                row.isLast === next.isLast
            );
        })
);

export function MessageList({ start, end }: { start: number; end?: number }) {
    const { styles, cx } = useStyles();
    const messages = useChatMessages();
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

    return (
        <div className={cx('message-list', styles.toString())}>
            {rowGroups(messages, start, end).map(({ key, rows }) => (
                <MessageGroup
                    key={key}
                    rows={rows}
                    isStreaming={isStreaming}
                    error={error}
                    pendingInteractionCount={pendingInteractionCount}
                />
            ))}
            {/* 首输出前失败时 SDK 可能还没有创建 assistant 消息，仍在原用户消息下提供重试入口。 */}
            {end === undefined && error && !isStreaming && messages.at(-1)?.role !== 'assistant' && (
                <MessageRow
                    message={{ id: 'reply-error', role: 'assistant', parts: [] }}
                    isLast
                    error={error}
                    busy={pendingInteractionCount > 0}
                />
            )}
        </div>
    );
}
