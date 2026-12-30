import { Button } from 'antd';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStickToBottom } from 'use-stick-to-bottom';

import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useWorkspacePanelStore } from '@/stores/workspacePanelStore';

import { REVEAL_PENDING_EVENT } from '../approval/locate';
import { useChatActions, useChatMessages, useChatRun } from '../chat-context';
import { ChatScrollContext, type ChatScrollControl } from '../chat-scroll-context';
import { MessageList } from '../MessageList';

import { earlierStart, historyStart, initialHistory, savePosition, generationPhase } from './history';
import { SearchBar } from './SearchBar';
import useStyles from './styles';
import { around, laterEnd, liveStart } from './window';

// 仅让状态行每秒更新，避免定时刷新整段聊天。计时从本次观察到生成开始，不推测后台运行时长。
function GenerationProgress({ visible, phase, onStop }: { visible: boolean; phase: string; onStop: () => void }) {
    const [seconds, setSeconds] = useState(0);
    useEffect(() => {
        const start = Date.now();
        const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
        return () => clearInterval(timer);
    }, []);
    if (!visible) return null;
    return (
        <div className="chat-transcript-notice chat-waiting">
            <LoaderCircle aria-hidden />
            <span role="status">{phase === '正在执行工具' || phase === '正在推理' ? '本轮用时' : phase}</span>
            <span role="timer">
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
            </span>
            {seconds >= 30 && (
                <Button size="small" type="link" onClick={onStop}>
                    停止生成
                </Button>
            )}
        </div>
    );
}

interface ChatTranscriptProps {
    /** 会话内独立保存历史阅读位置 */
    conversationKey?: string;
    searching?: boolean;
    searchTarget?: { query: string; messageId: string };
    closeSearch: () => void;
}

/**
 * 消息滚动区：滚动容器 + 贴底跟随 + 消息列表。
 *
 * 贴底改用 `use-stick-to-bottom` 的弹簧追底：流式内容高度是离散增长的（一次换行、一行表格），
 * 旧实现每次增高直接写 `scrollTop = scrollHeight`，视觉上是「静止 → 硬跳几十像素 → 静止」。
 * 弹簧动画让目标位置随内容实时更新、位置连续逼近，观感是持续滚动。
 *
 * 库内部用 ResizeObserver 监听内容高度，自行区分「用户滚动」与「程序滚动」（记录自己写入的
 * scrollTop 并跳过对应事件），用户上滚立即解除跟随、拖选正文时不打断。
 *
 * 本组件消费 `ChatMessagesContext`，随 token 重渲染——贴底逻辑本来就需要感知消息变化；
 * 它渲染的子树只有消息列表与两个瞬时提示，标题栏、输入框等同级 UI 不受影响。
 */
export function ChatTranscript({
    conversationKey = 'draft',
    searching,
    searchTarget,
    closeSearch
}: ChatTranscriptProps) {
    const { styles, cx } = useStyles();
    const messages = useChatMessages();
    const reducedMotion = useReducedMotion();
    const { loading, error, isCompacting, retrying, pendingInteractionCount } = useChatRun();
    const actions = useChatActions();
    const summary = useWorkspacePanelStore((s) => s.summaries[conversationKey]?.at(-1));

    const [initial] = useState(() => initialHistory(conversationKey, messages, searchTarget?.messageId));
    const [first, setFirst] = useState(initial.start);
    const start = historyStart(messages, first);
    const [limit, setLimit] = useState<number | undefined>(initial.end);
    const end = limit != null && limit < messages.length && limit > start ? limit : undefined;
    const [location, setLocation] = useState<{ id: string; query: string } | null>(null);
    const latest = useRef(messages);
    useLayoutEffect(() => {
        latest.current = messages;
    }, [messages]);
    const prepend = useRef<{ element: HTMLElement; top: number } | null>(null);

    const { scrollRef, contentRef, scrollToBottom, stopScroll, isAtBottom } = useStickToBottom({
        // 首帧直接落在最新一条，不要从顶部滑下来
        initial: initial.saved || initial.locating ? false : 'instant',
        // 流式增长、高度变化时平滑追底
        resize: reducedMotion ? 'instant' : 'smooth'
    });

    const jump = useCallback(
        (index: number, query: string) => {
            const rows = latest.current;
            if (!rows[index]) {
                setLocation(null);
                return;
            }
            stopScroll();
            const range = around(rows, index);
            setFirst(range.start);
            setLimit(range.end < rows.length ? range.end : undefined);
            setLocation({ id: rows[index].id, query: query.trim() });
        },
        [stopScroll]
    );
    useLayoutEffect(() => {
        if (!location || !searching) return;
        const row = scrollRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(location.id)}"]`);
        if (!row) return;
        row.classList.add('search-hit');
        let target: Element = row;
        // 用文本范围标记命中，不重写 Markdown DOM 或插入 HTML。
        if (location.query && CSS.highlights) {
            const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
            let node = walker.nextNode();
            const term = location.query.toLowerCase();
            const marks = new Highlight();
            while (node) {
                // 命中数按消息计，消息内同一文本节点的重复关键词也应全部标出。
                const value = (node.textContent ?? '').toLowerCase();
                for (
                    let i = value.indexOf(term);
                    i >= 0 && i + term.length <= (node.textContent?.length ?? 0);
                    i = value.indexOf(term, i + term.length)
                ) {
                    const range = new Range();
                    range.setStart(node, i);
                    range.setEnd(node, i + term.length);
                    marks.add(range);
                    if (target === row && node.parentElement) target = node.parentElement;
                }
                node = walker.nextNode();
            }
            CSS.highlights.set('chat-result', marks);
        }
        target.scrollIntoView({ block: 'center', inline: 'nearest' });
        return () => {
            row.classList.remove('search-hit');
            CSS.highlights?.delete('chat-result');
        };
    }, [location, searching, scrollRef]);
    useEffect(() => {
        if (!end) return;
        // 查找历史时末轮可能未挂载，定位审批前先恢复末轮所在的消息窗口。
        const reveal = () => {
            setLocation(null);
            setLimit(undefined);
            setFirst(earlierStart(latest.current));
        };
        window.addEventListener(REVEAL_PENDING_EVENT, reveal);
        return () => window.removeEventListener(REVEAL_PENDING_EVENT, reveal);
    }, [end]);
    const [bottomRequest, setBottomRequest] = useState(0);
    const goLatest = () => {
        // 离开历史窗口时同步退出定位，否则查找栏仍显示已卸载的命中项。
        if (searching) closeSearch();
        setLocation(null);
        setLimit(undefined);
        setFirst(earlierStart(messages));
        setBottomRequest((n) => n + 1);
    };
    useLayoutEffect(() => {
        if (bottomRequest) void scrollToBottom('instant');
    }, [bottomRequest, scrollToBottom]);

    // 切换会话时记录视口顶端对应的实际消息。切回来时按行恢复，避免窗口宽度变化造成位置偏移。
    useLayoutEffect(() => {
        const viewport = scrollRef.current;
        if (!viewport) return;
        const saved = initial.saved;
        const anchor =
            saved && viewport.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(saved.anchorId)}"]`);
        if (initial.locating) {
            stopScroll();
        } else if (anchor && saved) {
            stopScroll();
            viewport.scrollTop +=
                anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top - saved.offset;
        } else {
            void scrollToBottom('instant');
        }
        return () => {
            if (
                !viewport.querySelector('.chat-history-newer') &&
                viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= 4
            ) {
                savePosition(conversationKey);
                return;
            }
            const { top, bottom } = viewport.getBoundingClientRect();
            const rows = viewport.querySelectorAll<HTMLElement>('[data-message-id]');
            let visible: HTMLElement | undefined;
            let lastVisibleId: string | undefined;
            for (const row of rows) {
                const rect = row.getBoundingClientRect();
                if (rect.top >= bottom) break;
                if (rect.bottom <= top) continue;
                visible ??= row;
                lastVisibleId = row.dataset.messageId;
            }
            const firstId = rows[0]?.dataset.messageId;
            const anchorId = visible?.dataset.messageId;
            if (firstId && visible && anchorId)
                savePosition(conversationKey, {
                    firstId,
                    anchorId,
                    lastVisibleId,
                    endId: viewport.querySelector<HTMLElement>('.chat-history-newer')?.dataset.endId,
                    offset: visible.getBoundingClientRect().top - top
                });
        };
    }, [conversationKey, initial, scrollRef, scrollToBottom, stopScroll]);

    const previousTop = useRef(0);
    const showEarlier = () => {
        const element = scrollRef.current?.querySelector<HTMLElement>('[data-message-id]');
        if (!element || !start || prepend.current) return;
        stopScroll();
        prepend.current = { element, top: element.getBoundingClientRect().top };
        setFirst(earlierStart(messages, start));
    };
    useLayoutEffect(() => {
        // 已关闭浏览器自动滚动锚定，插入历史后手动保持原首行的屏幕位置。
        const pending = prepend.current;
        prepend.current = null;
        if (pending && scrollRef.current && pending.element.isConnected) {
            scrollRef.current.scrollTop += pending.element.getBoundingClientRect().top - pending.top;
        }
    }, [start, scrollRef]);

    const lastMessage = messages.at(-1);
    // 等待审批时流可能已暂停。保持同轮计时器挂载，隐藏提示行，避免恢复后重算 30 秒。
    const phase = generationPhase(lastMessage);
    const paused = pendingInteractionCount > 0 || isCompacting || !!retrying;
    const turnId = messages.findLast((m) => m.role === 'user')?.id;
    // 只有后端确认当前轮停止才提供恢复入口，避免把断网、待审批或旧轮次误当作可继续。
    const stopped =
        !loading &&
        !error &&
        !pendingInteractionCount &&
        summary?.status === 'stopped' &&
        summary.turnId === turnId &&
        !(lastMessage?.metadata as { stopReason?: string } | undefined)?.stopReason;
    // 进度只使用当前轮实际任务，不用经过时间估算模型的完成比例。
    const tasks = summary && summary.turnId === turnId && (loading || pendingInteractionCount > 0) ? summary.tasks : [];
    const done = tasks.filter((t) => t.status === 'completed').length;
    const active = tasks.find((t) => t.status === 'in_progress');
    const previousLast = useRef(lastMessage?.id);
    useEffect(() => {
        if (lastMessage?.role === 'user' && lastMessage.id !== previousLast.current) {
            setLimit(undefined);
            setLocation(null);
            setFirst((current) => (end ? earlierStart(messages) : Math.max(current, liveStart(messages))));
            void scrollToBottom('instant');
        }
        previousLast.current = lastMessage?.id;
    }, [lastMessage?.id, lastMessage?.role, scrollToBottom, messages, end]);

    const scrollControl = useMemo<ChatScrollControl>(() => ({ stopScroll }), [stopScroll]);

    return (
        <div className={cx('chat-transcript', styles.toString())}>
            {searching && (
                <SearchBar
                    key={searchTarget ? JSON.stringify([searchTarget.query, searchTarget.messageId]) : 'manual'}
                    initial={searchTarget}
                    messages={messages}
                    jump={jump}
                    close={() => {
                        setLocation(null);
                        closeSearch();
                    }}
                />
            )}
            {tasks.length > 0 && (
                <div className="transcript-progress" role="status">
                    <progress value={done} max={tasks.length} aria-label="本轮任务进度" />
                    <span>
                        {done} / {tasks.length}
                    </span>
                    <span title={active?.subject}>
                        {pendingInteractionCount
                            ? '等待确认'
                            : active?.activeForm ||
                              active?.subject ||
                              (done === tasks.length ? '正在整理结果' : '正在处理任务')}
                    </span>
                </div>
            )}
            <div
                className="chat-transcript-scroll"
                ref={scrollRef}
                onScroll={({ currentTarget }) => {
                    // 仅向上阅读且接近顶部时追加一页，首屏贴底、位置恢复和补偿滚动不触发预加载。
                    const top = currentTarget.scrollTop;
                    const upward = top < previousTop.current;
                    previousTop.current = top;
                    if (upward && top < 160 && !searching) showEarlier();
                }}
                role="region"
                aria-label="对话记录"
                tabIndex={0}
            >
                <div className="chat-transcript-inner" ref={contentRef}>
                    <ChatScrollContext.Provider value={scrollControl}>
                        {start > 0 && (
                            <div className="chat-history-earlier">
                                <Button type="link" size="small" onClick={showEarlier}>
                                    查看更早消息（还有 {start} 条）
                                </Button>
                            </div>
                        )}
                        <MessageList start={start} end={end} location={searching && location ? location : undefined} />
                        {end !== undefined && (
                            <div className="chat-history-newer" data-end-id={messages[end]?.id}>
                                <Button size="small" type="link" onClick={() => setLimit(laterEnd(messages, end))}>
                                    查看后续消息（还有 {messages.length - end} 条）
                                </Button>
                            </div>
                        )}
                    </ChatScrollContext.Provider>
                    {!end && stopped && (
                        <div className="chat-transcript-notice" role="status">
                            <span>已停止生成</span>
                            <Button
                                size="small"
                                onClick={
                                    lastMessage?.role === 'user'
                                        ? () => void actions.regenerate(lastMessage.id)
                                        : actions.continueRun
                                }
                            >
                                {lastMessage?.role === 'user' ? '重新发送' : '继续生成'}
                            </Button>
                        </div>
                    )}
                    {!end && isCompacting && (
                        <div className="chat-transcript-notice" role="status">
                            <LoaderCircle />
                            <span>正在压缩上下文…</span>
                        </div>
                    )}
                    {!end && retrying && (
                        <div className="chat-transcript-notice" role="status">
                            <LoaderCircle />
                            <span>
                                模型服务繁忙，正在重试（{retrying.attempt}/{retrying.max}）…
                            </span>
                        </div>
                    )}
                </div>
            </div>
            {(loading || paused) && (
                <GenerationProgress key={turnId} visible={loading && !paused} phase={phase} onStop={actions.stop} />
            )}
            {(end !== undefined || !isAtBottom) && (
                <Button
                    className="chat-transcript-back-bottom"
                    shape={loading || end ? 'round' : 'circle'}
                    size="small"
                    icon={<ChevronDown />}
                    onClick={end ? goLatest : () => void scrollToBottom(reducedMotion ? 'instant' : 'smooth')}
                    aria-label={loading ? '回到底部，正在生成' : '回到底部'}
                    title="回到底部"
                >
                    {loading ? '正在生成' : end ? '回到最新' : null}
                </Button>
            )}
        </div>
    );
}

export default ChatTranscript;
