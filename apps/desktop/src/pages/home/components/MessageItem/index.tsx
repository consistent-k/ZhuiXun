import {
    LeftOutlined,
    RightOutlined,
    CopyOutlined,
    EditOutlined,
    ReloadOutlined,
    ThunderboltOutlined,
    UndoOutlined
} from '@ant-design/icons';
import type { CommandPartData, TurnStopReason } from '@zhuixun/shared';
import { getToolName, type UIMessage } from 'ai';
import { App, Button, Popconfirm, Popover, Tag } from 'antd';
import { memo, useMemo, useState, type ReactNode } from 'react';

import { attachmentWarnings } from '@/chat/attachment-label';
import { citationDisplay } from '@/chat/file-citation';
import { versions } from '@/chat/revisions';
import Disclosure from '@/components/Disclosure';
import ReviewSuggestion from '@/components/WorkspaceFiles/ReviewSuggestion';
import { SUCCESS_CODE } from '@/constant/code';
import { previewRewindApi, rewindConversationApi } from '@/services';
import { useChatStore } from '@/stores';
import { chatRegistry } from '@/stores/chatRegistry';
import { useComposerDraftStore } from '@/stores/composerDraftStore';
import { useInlineEditStore, editableAnswerId } from '@/stores/inlineEditStore';

import { ActivityGroup } from '../activity/ActivityGroup';
import { buildTimeline, processRanges } from '../activity/model';
import { AskQuestionCard } from '../AskQuestionCard';
import { useChatActions, usePendingQuestionIds } from '../chat-context';
import { LoopGuardNotice } from '../LoopGuardNotice';
import { StreamingMarkdown } from '../StreamingMarkdown';
import { TaskListCard } from '../TaskListCard';
import { ThinkingBlock } from '../ThinkingBlock';
import { FileTurnContext, parseFileReference } from '../WorkspacePanel/file-reference';
import { FileReference } from '../WorkspacePanel/FileReference';

import { appendDraft, canReplaceReply, messageText } from './actions';
import { InlineEdit } from './InlineEdit';
import useStyles from './styles';

/** 渲染单个附件 file part：图片直接缩略展示，其它类型（PDF 等）给可点击下载的文件条。 */
function renderFilePart(part: { mediaType?: string; url?: string; filename?: string }, key: string): ReactNode {
    if (!part.url) return null;
    // 附件链接只认本机附件引用，其他协议不能转入工作区预览或交给系统打开。
    const reference = parseFileReference(part.url);
    if (reference?.kind === 'attachment')
        return <FileReference key={key} reference={{ ...reference, name: part.filename ?? '附件' }} />;
    const link = URL.parse(part.url);
    if (!link || !['http:', 'https:'].includes(link.protocol) || link.username || link.password)
        return <span key={key}>{part.filename ?? '文件'}</span>;
    return (
        <a key={key} href={part.url} target="_blank" rel="noreferrer">
            {part.filename ?? '文件'}
        </a>
    );
}

interface MessageRowProps {
    message: UIMessage;
    turnId?: string;
    request?: UIMessage;
    lastReply?: UIMessage;
    /** 该消息是否正在流式生成 */
    streaming?: boolean;
    /** 是否为会话最后一条消息（停止提示的「继续 / 重试」只对最后一条有意义） */
    isLast?: boolean;
    /** 会话正在生成（禁用继续 / 重试）；只对最后一条有意义，其余行恒为 false */
    busy?: boolean;
    /** 只传入最后一条消息的实时生成错误，不修改消息历史。 */
    error?: Error;
}

/** assistant 消息 metadata 中与停止提示相关的字段（后端 modules/chat/service.ts 写入） */
interface StopMeta {
    interrupted?: boolean;
    droppedAttachmentCount?: number;
    attachmentFailures?: unknown;
    attachmentNotices?: unknown;
    stopReason?: TurnStopReason;
    steps?: number;
}

/**
 * 单条消息。用 `memo` 包住：AI SDK 的 `replaceMessage` 只克隆正在流式的那条消息，历史消息对象引用不变，
 * 所以流式更新时只有最后一行真正重渲染。回调一律走 Context（引用恒定），不进入 props。
 */
export const MessageRow = memo(function MessageRow({
    message,
    turnId,
    request,
    lastReply,
    streaming,
    isLast,
    busy,
    error
}: MessageRowProps) {
    const { styles, cx } = useStyles();
    const { message: messageApi, modal } = App.useApp();
    const actions = useChatActions();
    const pendingQuestionIds = usePendingQuestionIds();
    const currentConversationId = useChatStore((s) => s.currentConversationId);
    const isUser = message.role === 'user';
    const source = (message.metadata as { source?: string } | undefined)?.source;
    const scheduled = source === 'reminder' || source === 'automation';
    const author = source === 'reminder' ? '固定提醒' : source === 'automation' ? '定时任务' : '你';
    const timeline = useMemo(() => (isUser ? [] : buildTimeline(message.parts)), [isUser, message.parts]);

    /** 回滚到本条用户消息：还原该轮及其后 Write/Edit 触碰的文件，并把对话截断到此。 */
    const handleRewind = async (turns: string[]) => {
        if (!currentConversationId) return;
        if (chatRegistry.getStreamingIds().has(currentConversationId)) {
            messageApi.warning('请先停止生成，再回滚会话');
            return;
        }
        const store = useChatStore.getState();
        if (store.rewindingIds.has(currentConversationId) || store.currentConversationId !== currentConversationId)
            return;
        store.setRewinding(currentConversationId, true);
        try {
            const res = await rewindConversationApi(currentConversationId, message.id, turns);
            if (res.code !== SUCCESS_CODE || res.data?.meta?.id !== currentConversationId) return;
            chatRegistry.dispose(currentConversationId);
            useChatStore.getState().invalidateRewoundHistory(res.data.meta);
            const { restored, deleted, skipped } = res.data.files;
            const changes = [
                restored.length && `还原 ${restored.length} 个文件`,
                deleted.length && `删除 ${deleted.length} 个新建文件`,
                skipped.length && `${skipped.length} 个文件未还原`
            ].filter(Boolean);
            const feedback = ['会话已回滚', ...changes].join('，');
            if (skipped.length) messageApi.warning(feedback);
            else messageApi.success(feedback);
        } finally {
            store.setRewinding(currentConversationId, false);
        }
    };

    const [previewing, setPreviewing] = useState(false);
    const previewRewind = async () => {
        if (!currentConversationId || previewing) return;
        setPreviewing(true);
        try {
            const res = await previewRewindApi(currentConversationId, message.id);
            if (
                res.code !== SUCCESS_CODE ||
                !res.data ||
                useChatStore.getState().currentConversationId !== currentConversationId
            )
                return;
            const { turns, files } = res.data;
            const groups = [
                ['将还原', files.restored],
                ['将删除', files.deleted],
                ['无法还原', files.skipped]
            ] as const;
            modal.confirm({
                title: `回滚 ${turns.length} 轮对话？`,
                content: (
                    <div>
                        <p>将移除这条消息及后续对话。仅还原有检查点的文件，可能覆盖之后的手动修改。此操作不可撤销。</p>
                        <div style={{ maxHeight: '35vh', overflow: 'auto', overflowWrap: 'anywhere' }}>
                            {groups.map(([label, paths]) =>
                                paths.length ? (
                                    <div key={label}>
                                        <strong>
                                            {label} · {paths.length}
                                        </strong>
                                        {paths.map((file) => (
                                            <div key={file}>{file}</div>
                                        ))}
                                    </div>
                                ) : null
                            )}
                            {groups.every(([, paths]) => !paths.length) && '未记录可回滚的文件。'}
                        </div>
                    </div>
                ),
                okText: '确认回滚',
                okButtonProps: { danger: true },
                cancelText: '取消',
                onOk: () => handleRewind(turns)
            });
        } finally {
            setPreviewing(false);
        }
    };

    const editing = useInlineEditStore((s) =>
        isUser
            ? s.edits.find((e) => e.conversationId === currentConversationId && e.messageId === message.id)
            : undefined
    );
    const [selected, setSelected] = useState<number | null>(null);
    const history = useMemo(() => versions(request), [request]);
    const index = selected ?? history.length;
    const revision = history[index];
    const text = useMemo(() => revision?.answer ?? messageText(message), [message, revision]);
    const editable = isUser && message.parts.every((part) => part.type === 'text') && !text.trim().startsWith('/');

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(text);
            messageApi.success('已复制');
        } catch {
            messageApi.error('复制失败，请手动选择');
        }
    };
    const edit = () => {
        if (!currentConversationId || currentConversationId !== useChatStore.getState().currentConversationId) return;
        if (editable) {
            useInlineEditStore.getState().start({
                conversationId: currentConversationId,
                messageId: message.id,
                original: text,
                text,
                answerId: lastReply && canReplaceReply(lastReply) ? lastReply.id : undefined
            });
            return;
        }
        const store = useComposerDraftStore.getState();
        const previous = store.drafts[currentConversationId]?.text;
        store.update(currentConversationId, (draft) => ({ ...draft, text: appendDraft(draft.text, text) }));
        const appended = previous && previous !== text;
        if (message.parts.some((p) => p.type === 'file')) {
            messageApi.info(appended ? '原文已追加到草稿末尾，原附件需重新添加' : '只带回文字，原附件需重新添加');
        } else if (appended) messageApi.info('原文已追加到草稿末尾');
        requestAnimationFrame(() => {
            if (currentConversationId !== useChatStore.getState().currentConversationId) return;
            const editor = document.querySelector<HTMLTextAreaElement>('#chat-composer textarea');
            editor?.focus();
            if (editor) editor.setSelectionRange(editor.value.length, editor.value.length);
        });
    };

    const content: ReactNode = revision ? (
        <>
            {!!revision.question && <div className="reply-version-question">{revision.question}</div>}
            <StreamingMarkdown text={revision.answer} streaming={false} safeFile />
        </>
    ) : isUser ? (
        renderUserParts(message, cx('message-item-command-popover', styles.toString()))
    ) : (
        renderAssistantParts(
            timeline,
            message.id,
            Boolean(streaming),
            'message-item-cursor',
            actions,
            currentConversationId ?? '',
            pendingQuestionIds,
            Boolean((message.metadata as StopMeta | undefined)?.interrupted)
        )
    );

    const stop = isUser ? undefined : (message.metadata as StopMeta | undefined);
    const warnings = attachmentWarnings(stop?.droppedAttachmentCount, stop?.attachmentFailures);
    if (Array.isArray(stop?.attachmentNotices)) {
        for (const notice of stop.attachmentNotices)
            if (typeof notice === 'string' && notice && !warnings.includes(notice)) warnings.push(notice);
    }
    // 停止提示只挂在最后一条 assistant 消息上：之后用户已继续对话则不再提示
    // 错误流不一定带 finish metadata；实时错误与已保存的 stopReason 共用一个入口，避免漏报或重复提示。
    const reason = isUser ? undefined : error ? 'error' : stop?.stopReason;
    const stopNotice =
        reason && isLast && !streaming ? (
            <LoopGuardNotice
                reason={reason}
                steps={stop?.steps}
                error={error}
                hasOutput={content !== null}
                onContinue={actions.continueRun}
                onRetry={() => actions.regenerate()}
                disabled={busy}
            />
        ) : null;

    // 助手消息无任何可见内容且非流式时，renderAssistantParts 返回 null：
    // 整条消息都不渲染，避免留下空的消息容器；出错的空消息仍保留停止提示以便重试。
    if (!isUser && content === null && !stopNotice && !warnings.length) return null;

    return (
        <FileTurnContext.Provider value={turnId}>
            <div
                className={cx(
                    'message-item',
                    editing && 'is-editing',
                    isUser ? 'message-item--user' : 'message-item--assistant',
                    styles.toString()
                )}
                data-message-id={message.id}
                id={isUser ? `chat-request-${message.id}` : undefined}
            >
                <div className="message-item-main">
                    <div className="message-item-author">
                        {!isUser && <img src="/favicon.svg" width={24} height={24} alt="" />}
                        <span>{isUser ? author : source === 'reminder' ? '提醒内容' : '追寻'}</span>
                        {history.length > 0 && !streaming && (
                            <div className="reply-versions">
                                <Button
                                    type="text"
                                    size="small"
                                    aria-label="上一版回答"
                                    icon={<LeftOutlined />}
                                    disabled={!index}
                                    onClick={() => setSelected(index - 1)}
                                />
                                <span role="status">
                                    {index + 1} / {history.length + 1}
                                </span>
                                <Button
                                    type="text"
                                    size="small"
                                    aria-label="下一版回答"
                                    icon={<RightOutlined />}
                                    disabled={!revision}
                                    onClick={() => setSelected(index + 1 === history.length ? null : index + 1)}
                                />
                                {revision && (
                                    <Button type="text" size="small" onClick={() => setSelected(null)}>
                                        返回最新版
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
                    <div
                        className={cx(
                            'message-item-bubble',
                            isUser ? 'message-item-bubble--user' : 'message-item-bubble--assistant'
                        )}
                    >
                        {warnings.length > 0 && (
                            <div role="status" className="message-item-attachment-warning">
                                {warnings.map((warning) => (
                                    <div key={warning}>{warning}</div>
                                ))}
                            </div>
                        )}
                        {editing && currentConversationId ? (
                            <InlineEdit
                                text={editing.text}
                                setText={(value) => useInlineEditStore.getState().update(editing, value)}
                                conversationId={currentConversationId}
                                answerId={editableAnswerId(editing, lastReply)}
                                close={() => useInlineEditStore.getState().close(editing)}
                            />
                        ) : (
                            content
                        )}
                    </div>
                    {!revision && stopNotice}
                    {/* 操作条：用户/助手都常驻占位（高度恒定），保证每条消息结构一致、间距均匀；
                    默认隐藏，悬停该条消息时淡入。回滚只对用户消息有意义。 */}
                    {!editing && content !== null && (
                        <div className="message-item-actions">
                            {text.trim() && (
                                <Button
                                    className="message-item-action-btn"
                                    type="text"
                                    size="small"
                                    icon={<CopyOutlined />}
                                    onClick={handleCopy}
                                >
                                    复制
                                </Button>
                            )}
                            {!scheduled && request && !revision && !busy && !streaming && !reason && text.trim() && (
                                <ReviewSuggestion key={message.id} prompt={messageText(request)} answer={text} />
                            )}
                            {!scheduled && isUser && currentConversationId && text.trim() && (
                                <Button
                                    type="text"
                                    size="small"
                                    className="message-item-action-btn"
                                    title={editable ? '编辑并重发' : '将文字带回输入框，保留原消息'}
                                    icon={<EditOutlined />}
                                    onClick={edit}
                                >
                                    编辑
                                </Button>
                            )}
                            {!scheduled &&
                                request &&
                                !revision &&
                                isLast &&
                                !busy &&
                                !reason &&
                                canReplaceReply(message) && (
                                    <Popconfirm
                                        title="重新生成回复？"
                                        description="原回答将保留在历史版本中。"
                                        okText="重新生成"
                                        cancelText="取消"
                                        onConfirm={() => actions.regenerate(message.id)}
                                    >
                                        <Button
                                            type="text"
                                            size="small"
                                            className="message-item-action-btn"
                                            icon={<ReloadOutlined />}
                                        >
                                            重新生成
                                        </Button>
                                    </Popconfirm>
                                )}
                            {isUser && currentConversationId && (
                                <Button
                                    className="message-item-action-btn"
                                    type="text"
                                    size="small"
                                    loading={previewing}
                                    icon={<UndoOutlined />}
                                    onClick={() => void previewRewind()}
                                >
                                    回滚
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </FileTurnContext.Provider>
    );
});

/**
 * 命令行的 Tag 已展示 `/{name}`，正文只保留其后的参数，避免同一命令行在气泡里重复出现
 * （落库的用户消息 parts 同时含原文 text 与 data-command）。名称对不上时原样返回，不吞用户文本。
 */
function textAfterCommand(text: string, name: string): string {
    const trimmed = text.trimStart();
    const head = `/${name}`;
    if (!trimmed.startsWith(head)) return text;
    const rest = trimmed.slice(head.length);
    // `/${name}xxx` 不是同一条命令（与输入框解析口径一致：命令名后必须空白或结束）
    if (rest && !/^\s/.test(rest)) return text;
    return rest.trim();
}

function renderUserParts(message: UIMessage, popoverClass: string): ReactNode {
    const text = messageText(message);
    const files = message.parts.filter((part) => part.type === 'file');
    // slash 命令：用可查看展开内容的 Tag 承载命令行，正文只渲染命令之外的参数
    const command = message.parts.find((part) => part.type === 'data-command') as
        { data?: Partial<CommandPartData> } | undefined;
    const nodes: ReactNode[] = [];
    if (command?.data?.name) {
        nodes.push(
            <Popover
                key="command"
                classNames={{ root: popoverClass }}
                title="命令展开内容"
                content={<pre className="message-item-command-expanded">{command.data.expanded ?? ''}</pre>}
            >
                <Tag className="message-item-command-tag" icon={<ThunderboltOutlined />}>
                    /{command.data.name}
                </Tag>
            </Popover>
        );
    }
    if (files.length > 0) {
        nodes.push(
            <div key="attachments" className="message-item-attachments">
                {files.map((part, i) => renderFilePart(part, `file-${i}`))}
            </div>
        );
    }
    const citations = !command && citationDisplay(text);
    if (citations) {
        nodes.push(
            <div key="references" className="message-item-attachments">
                {citations.files.map((file, index) => (
                    <Popover
                        key={index}
                        trigger="click"
                        classNames={{ root: popoverClass }}
                        title={file.title + ' · 发送时的内容'}
                        content={<pre className="message-item-command-expanded">{file.content}</pre>}
                    >
                        <Button size="small" type="dashed">
                            {file.title} · {file.content.length} 字
                        </Button>
                    </Popover>
                ))}
            </div>,
            <span key="instruction">{citations.instruction}</span>
        );
        return nodes;
    }
    const bodyText = command?.data?.name ? textAfterCommand(text, command.data.name) : text;
    if (bodyText) nodes.push(<span key="text">{bodyText}</span>);
    return nodes;
}

function ProcessSummary({ count, issues, children }: { count: number; issues: number; children: ReactNode }) {
    const [open, setOpen] = useState(false);
    return (
        <div className="message-process">
            <Button
                type="text"
                size="small"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                icon={<RightOutlined rotate={open ? 90 : 0} />}
            >
                过程记录 · {count} 个操作{issues > 0 && <Tag color="warning">{issues} 项需注意</Tag>}
            </Button>
            <Disclosure open={open}>{children}</Disclosure>
        </div>
    );
}

function renderAssistantParts(
    nodes: ReturnType<typeof buildTimeline>,
    messageId: string,
    streaming: boolean,
    cursorClass: string,
    actions: ReturnType<typeof useChatActions>,
    conversationId: string,
    pendingQuestionIds: ReadonlySet<string>,
    interrupted: boolean
): ReactNode {
    const rendered: ReactNode[] = [];
    const ranges = streaming ? new Map<number, { end: number; count: number; issues: number }>() : processRanges(nodes);
    let active: ReactNode[] = rendered;
    let end = -1;
    let hasVisibleContent = false;

    nodes.forEach((node, index) => {
        if (index === end) active = rendered;
        const range = ranges.get(index);
        if (range) {
            end = range.end;
            active = [];
            rendered.push(
                <ProcessSummary key={'process:' + node.key} count={range.count} issues={range.issues}>
                    {active}
                </ProcessSummary>
            );
        }
        if (node.kind === 'text') {
            if (!node.part.text) return;
            hasVisibleContent = true;
            // openLinksInNewTab：正文链接统一加 target="_blank"。web 下开新标签页；Electron 下经 window.open
            // 命中主进程 setWindowOpenHandler → shell.openExternal 用系统默认浏览器打开，避免替换当前应用地址。
            // StreamingMarkdown：按顶层块切分逐块渲染，已完成的块被 memo 冻结，流式中只重算末尾一块。
            // 只有「消息仍在流式 且 该 text 是最后一个节点」才算增长中，末尾块才开 XMarkdown 的流式缓存。
            active.push(
                <StreamingMarkdown
                    key={node.key}
                    text={node.part.text}
                    streaming={streaming && index === nodes.length - 1}
                />
            );
            return;
        }
        if (node.kind === 'reasoning') {
            if (!node.part.text) return;
            hasVisibleContent = true;
            active.push(
                <ThinkingBlock
                    key={node.key}
                    text={node.part.text}
                    count={node.count}
                    done={!streaming || node.part.state === 'done'}
                    interrupted={!streaming && node.part.state === 'streaming'}
                />
            );
            return;
        }
        if (node.kind === 'file') {
            hasVisibleContent = true;
            active.push(
                <div key={node.key} className="message-item-attachments">
                    {renderFilePart(node.part, `file-inner-${node.key}`)}
                </div>
            );
            return;
        }
        if (node.kind === 'question') {
            hasVisibleContent = true;
            active.push(
                <AskQuestionCard
                    key={node.key}
                    conversationId={conversationId}
                    messageId={messageId}
                    canAnswer={pendingQuestionIds.has(node.part.toolCallId)}
                    toolCallId={node.part.toolCallId}
                    state={node.part.state}
                    input={'input' in node.part ? node.part.input : undefined}
                    output={'output' in node.part ? node.part.output : undefined}
                    onAnswer={actions.answerQuestion}
                />
            );
            return;
        }
        if (node.kind === 'task') {
            hasVisibleContent = true;
            active.push(
                <TaskListCard
                    key={node.key}
                    toolName={getToolName(node.part)}
                    state={node.part.state}
                    output={'output' in node.part ? node.part.output : undefined}
                    errorText={'errorText' in node.part ? node.part.errorText : undefined}
                />
            );
            return;
        }

        hasVisibleContent = true;
        // 首个工具出现时就挂载分组，流式追加第二个工具时保留用户的展开态。
        active.push(<ActivityGroup key={node.key} items={node.items} streaming={streaming} />);
    });

    // 旧版中断消息只有末尾未闭合的思考片段，不改写历史数据。
    const tail = nodes.at(-1);
    if (!streaming && (interrupted || (tail?.kind === 'reasoning' && tail.part.state === 'streaming'))) {
        hasVisibleContent = true;
        rendered.push(
            <div key="interrupted" role="status">
                {tail?.kind === 'text' && tail.part.text.trim()
                    ? '生成已中断，以上为部分回复。'
                    : '本轮已中断，未生成最终答复。'}
            </div>
        );
    }
    if (streaming && hasVisibleContent && nodes.at(-1)?.kind === 'text') {
        rendered.push(<span key="cursor" className={cursorClass} />);
    } else if (!hasVisibleContent) {
        // 空的 assistant 消息（如出错且无任何输出）不留空白气泡
        return null;
    }

    return rendered;
}

export default MessageRow;
