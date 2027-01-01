import { Button } from 'antd';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useWorkspacePanelStore } from '@/stores/workspacePanelStore';

import { REVEAL_PENDING_EVENT, type PendingTarget } from '../approval/locate';
import { useChatActions, useChatMessages, useChatRun } from '../chat-context';
import { ChatScrollContext, type ChatScrollControl } from '../chat-scroll-context';
import { MessageList } from '../MessageList';

import { generationPhase } from './history';
import { MessageNavigator } from './MessageNavigator';
import { SearchBar } from './SearchBar';
import useStyles from './styles';
import { useTranscriptScroll } from './useTranscriptScroll';
import { indexTurns } from './window';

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

function highlightResult(row: HTMLElement, location: { query: string }) {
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
    return target;
}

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

    const { turns, prompts } = useMemo(() => indexTurns(messages), [messages]);
    const [location, setLocation] = useState<(PendingTarget & { query?: string }) | null>(null);
    const {
        latest,
        host,
        height,
        ready,
        overflow,
        current,
        listRef,
        scrollRef,
        stopScroll,
        scrollToBottom,
        isAtBottom
    } = useTranscriptScroll(conversationKey, messages, reducedMotion);
    const jump = useCallback((id: string | undefined, query: string) => {
        setLocation(id ? { id, query: query.trim() } : null);
    }, []);
    useEffect(() => {
        const reveal = (e: Event) => setLocation((e as CustomEvent<PendingTarget>).detail);
        window.addEventListener(REVEAL_PENDING_EVENT, reveal);
        return () => window.removeEventListener(REVEAL_PENDING_EVENT, reveal);
    }, []);
    useLayoutEffect(() => {
        if (!ready || !location) return;
        if (!latest.current.some((m) => m.id === location.id)) return;
        stopScroll();
        listRef.current?.scrollTo({ key: location.id, align: 'top', offset: 16 });
        // 虚拟行由 Listy 在布局阶段挂载，下一帧再定位行内命中或提问控件。
        let hit: HTMLElement | undefined;
        let pulse: Animation | undefined;
        const frame = requestAnimationFrame(() => {
            const row = scrollRef.current?.querySelector<HTMLElement>(
                '[data-row-id="' + CSS.escape(location.id) + '"]'
            );
            if (!row) return;
            if (location.toolCallId) {
                const card = row.querySelector<HTMLElement>(
                    '[data-question-anchor="' + CSS.escape(location.toolCallId) + '"]'
                );
                card?.scrollIntoView({ block: 'center' });
                if (location.keyboard)
                    card?.querySelector<HTMLElement>(
                        'input:enabled:not([type="hidden"]),textarea:enabled,button:enabled'
                    )?.focus({ preventScroll: true });
            } else if (location.query !== undefined) {
                hit = row;
                const target = highlightResult(row, { query: location.query });
                if (target !== row) target.scrollIntoView({ block: 'center', inline: 'nearest' });
            } else if (!reducedMotion) {
                const bubble = row.querySelector<HTMLElement>('.message-item-bubble--user');
                pulse = bubble?.animate(
                    [
                        {},
                        {
                            offset: 0.18,
                            backgroundColor: 'color-mix(in srgb, var(--color-primary) 12%, var(--color-surface-soft))',
                            boxShadow: '0 0 0 3px color-mix(in srgb, var(--color-primary) 10%, transparent)'
                        },
                        {}
                    ],
                    { duration: 950, easing: 'ease-out' }
                );
            }
        });
        return () => {
            cancelAnimationFrame(frame);
            pulse?.cancel();
            hit?.classList.remove('search-hit');
            CSS.highlights?.delete('chat-result');
        };
    }, [location, ready, latest, scrollRef, listRef, stopScroll, reducedMotion]);
    const goLatest = () => {
        if (searching) closeSearch();
        setLocation(null);
        scrollToBottom();
    };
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
            setLocation(null);

            scrollToBottom();
        }
        previousLast.current = lastMessage?.id;
    }, [lastMessage?.id, lastMessage?.role, scrollToBottom]);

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
            <div className="chat-transcript-scroll" ref={host} role="region" aria-label="对话记录" tabIndex={0}>
                <ChatScrollContext.Provider value={scrollControl}>
                    <MessageList
                        listRef={listRef}
                        height={height}
                        turns={turns}
                        prompts={prompts}
                        location={
                            searching && location?.query !== undefined
                                ? { id: location.id, query: location.query }
                                : undefined
                        }
                    >
                        {stopped && (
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
                        {isCompacting && (
                            <div className="chat-transcript-notice" role="status">
                                <LoaderCircle />
                                <span>正在压缩上下文…</span>
                            </div>
                        )}
                        {retrying && (
                            <div className="chat-transcript-notice" role="status">
                                <LoaderCircle />
                                <span>
                                    模型服务繁忙，正在重试（{retrying.attempt}/{retrying.max}）…
                                </span>
                            </div>
                        )}
                    </MessageList>
                </ChatScrollContext.Provider>
                {overflow && (
                    <MessageNavigator
                        messages={messages}
                        height={height}
                        prompts={prompts}
                        current={current}
                        jump={(id) => {
                            if (searching) closeSearch();
                            setLocation({ id });
                        }}
                    />
                )}
            </div>
            {(loading || paused) && (
                <GenerationProgress key={turnId} visible={loading && !paused} phase={phase} onStop={actions.stop} />
            )}
            {overflow && !isAtBottom && (
                <Button
                    className="chat-transcript-back-bottom"
                    shape={loading ? 'round' : 'circle'}
                    size="small"
                    icon={<ChevronDown />}
                    onClick={goLatest}
                    aria-label={loading ? '回到底部，正在生成' : '回到底部'}
                    title="回到底部"
                >
                    {loading ? '正在生成' : null}
                </Button>
            )}
        </div>
    );
}

export default ChatTranscript;
