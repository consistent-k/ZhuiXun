import type { UIMessage } from 'ai';
import type { ListyRef } from 'antd';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { restorePosition, savePosition } from './history';

export function useTranscriptScroll(conversationKey: string, messages: UIMessage[], reducedMotion: boolean) {
    const latest = useRef(messages);
    useLayoutEffect(() => {
        latest.current = messages;
    }, [messages]);
    const restoring = useRef(false);
    const listRef = useRef<ListyRef>(null);
    const host = useRef<HTMLDivElement>(null);
    const scrollRef = useRef<HTMLElement | null>(null);
    const [height, setHeight] = useState(0);
    const [current, setCurrent] = useState(0);
    const [overflow, setOverflow] = useState(false);
    const [isAtBottom, setIsAtBottom] = useState(true);
    const following = useRef(true);
    const stopScroll = useCallback(() => {
        following.current = false;
        restoring.current = false;
    }, []);
    const scrollToBottom = useCallback(() => {
        following.current = true;
        restoring.current = false;
        const last = latest.current.at(-1);
        if (last) listRef.current?.scrollTo({ key: last.id, align: 'bottom' });
    }, []);
    useLayoutEffect(() => {
        const node = host.current!;
        const measure = () => setHeight(node.clientHeight);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);
    const ready = height > 0 && messages.length > 0;
    useLayoutEffect(() => {
        if (!ready) return;
        // Listy 只公开 scrollTo。跟随逻辑必须观察实际滚动容器和全量占位层，不能观察会反复换行的可见子树。
        const region = host.current!;
        const viewport = region.querySelector<HTMLElement>('.message-list > [class$="-holder"]');
        const spacer = viewport?.firstElementChild;
        if (!viewport || !(spacer instanceof HTMLElement)) return;
        scrollRef.current = viewport;
        const saved = restorePosition(conversationKey, latest.current);
        let initialized = false;
        if (saved) {
            following.current = false;
            restoring.current = true;
            listRef.current?.scrollTo({ key: saved.anchorId, align: 'top', offset: Math.max(0, saved.offset) });
        } else scrollToBottom();
        // 未测量前直接传负偏移会越过长消息，先挂载目标再恢复行内像素。
        const frame = requestAnimationFrame(() => {
            initialized = true;
            if (!saved || !restoring.current) return;
            restoring.current = false;
            const anchor = viewport.querySelector<HTMLElement>('[data-row-id="' + CSS.escape(saved.anchorId) + '"]');
            if (anchor)
                listRef.current?.scrollTo(
                    viewport.scrollTop +
                        anchor.getBoundingClientRect().top -
                        viewport.getBoundingClientRect().top -
                        saved.offset
                );
        });
        const visible = (inset = 0) => {
            const top = viewport.getBoundingClientRect().top;
            return Array.from(viewport.querySelectorAll<HTMLElement>('[data-row-id]')).find(
                (row) => row.getBoundingClientRect().bottom > top + inset
            );
        };
        const update = () => {
            const extra = viewport.scrollHeight - viewport.clientHeight;
            setOverflow(extra > 1);
            setIsAtBottom(following.current || extra - viewport.scrollTop <= 2);
            const active =
                extra - viewport.scrollTop <= 3
                    ? Array.from(viewport.querySelectorAll<HTMLElement>('[data-turn]')).at(-1)
                    : visible(24);
            if (active) setCurrent(Number(active.dataset.turn));
        };
        // 只通过 Listy 更新位置。外部动画直接修改 scrollTop 会和虚拟列表的测量补偿互相覆盖。
        let previous = viewport.scrollTop;
        let animation = 0;
        const follow = () => {
            animation = 0;
            if (!following.current) return;
            const bottom = viewport.scrollHeight - viewport.clientHeight;
            const delta = bottom - viewport.scrollTop;
            if (delta <= 1) return;
            const smooth = initialized && !reducedMotion && delta > 4 && delta < viewport.clientHeight;
            listRef.current?.scrollTo(smooth ? viewport.scrollTop + delta * 0.32 : bottom);
            if (smooth) animation = requestAnimationFrame(follow);
        };
        const observer = new ResizeObserver(() => {
            update();
            if (!animation && following.current) animation = requestAnimationFrame(follow);
        });
        observer.observe(viewport);
        observer.observe(spacer);
        const onScroll = () => {
            const top = viewport.scrollTop;
            const bottom = viewport.scrollHeight - viewport.clientHeight - top <= 2;
            if (bottom && top > previous) following.current = true;
            if (!bottom && top < previous - 1) following.current = false;
            previous = top;

            update();
        };
        // Listy 隐藏原生滚动条，只有对话区域本身获得焦点时接管翻页键。
        const onKey = (event: KeyboardEvent) => {
            if (event.target !== region || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const page = viewport.clientHeight * 0.9;
            const delta: Record<string, number> = {
                ArrowUp: -40,
                ArrowDown: 40,
                PageUp: -page,
                PageDown: page,
                Home: -viewport.scrollTop
            };
            if (event.key === 'End') scrollToBottom();
            else if (Object.hasOwn(delta, event.key)) {
                stopScroll();
                listRef.current?.scrollTo(Math.max(0, viewport.scrollTop + delta[event.key]));
            } else return;
            event.preventDefault();
        };
        region.addEventListener('keydown', onKey);
        viewport.addEventListener('scroll', onScroll);
        const onWheel = (event: WheelEvent) => {
            if (event.deltaY < 0 && viewport.scrollTop > 0) stopScroll();
        };
        viewport.addEventListener('wheel', onWheel, { passive: true });
        return () => {
            observer.disconnect();
            region.removeEventListener('keydown', onKey);
            viewport.removeEventListener('scroll', onScroll);
            cancelAnimationFrame(animation);
            cancelAnimationFrame(frame);
            if (initialized) {
                const row = visible();
                if (viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 4)
                    savePosition(conversationKey);
                else if (row?.dataset.rowId)
                    savePosition(conversationKey, {
                        anchorId: row.dataset.rowId,
                        offset: row.getBoundingClientRect().top - viewport.getBoundingClientRect().top
                    });
            }
            viewport.removeEventListener('wheel', onWheel);
            scrollRef.current = null;
        };
    }, [ready, conversationKey, stopScroll, scrollToBottom, reducedMotion]);

    return {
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
    };
}
