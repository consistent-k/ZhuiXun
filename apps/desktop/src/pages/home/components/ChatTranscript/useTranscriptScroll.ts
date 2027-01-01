import type { UIMessage } from 'ai';
import type { ListyRef } from 'antd';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { restorePosition, savePosition } from './history';
import { useListViewport } from './listy-viewport';
import { innerConsumesWheel } from './scroll-input';

export function useTranscriptScroll(conversationKey: string, messages: UIMessage[], reducedMotion: boolean) {
    const latest = useRef(messages);
    const motionReduced = useRef(reducedMotion);
    useLayoutEffect(() => {
        motionReduced.current = reducedMotion;
    }, [reducedMotion]);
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
    // 定位和恢复即使被钳制到末尾，也必须等到用户主动回底才重启跟随。
    const following = useRef(true);
    const manualReturn = useRef(false);
    const stopScroll = useCallback(() => {
        following.current = false;
        restoring.current = false;
        manualReturn.current = false;
    }, []);
    const scrollToBottom = useCallback(() => {
        following.current = true;
        manualReturn.current = false;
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
    const nodes = useListViewport(host, height > 0 && messages.length > 0);
    useLayoutEffect(() => {
        const region = host.current!;
        if (!nodes || !region.contains(nodes.viewport)) return;
        const { viewport, spacer } = nodes;
        scrollRef.current = viewport;
        const saved = restorePosition(conversationKey, latest.current);
        let initialized = false;
        let reading = saved;
        if (saved) {
            stopScroll();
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
        const remember = () => {
            if (!viewport.isConnected || !viewport.clientHeight || !viewport.scrollHeight || restoring.current) return;
            if (following.current) {
                reading = undefined;
                return;
            }
            const row = visible();
            if (row?.dataset.rowId)
                reading = {
                    anchorId: row.dataset.rowId,
                    offset: row.getBoundingClientRect().top - viewport.getBoundingClientRect().top
                };
        };
        const update = () => {
            remember();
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
            const smooth = initialized && !motionReduced.current && delta > 4 && delta < viewport.clientHeight;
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
            if (bottom && top > previous && manualReturn.current) following.current = true;
            manualReturn.current = false;
            if (!bottom && top < previous - 1) following.current = false;
            previous = top;

            update();
        };
        const down = () => {
            restoring.current = false;
            const bottom = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 2;
            if (bottom) following.current = true;
            manualReturn.current = !bottom;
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
                if (delta[event.key] > 0) down();
                else stopScroll();
                listRef.current?.scrollTo(Math.max(0, viewport.scrollTop + delta[event.key]));
            } else return;
            event.preventDefault();
        };
        region.addEventListener('keydown', onKey);
        viewport.addEventListener('scroll', onScroll);
        const onWheel = (event: WheelEvent) => {
            if (innerConsumesWheel(event, viewport)) {
                event.stopPropagation();
                return;
            }
            if (event.deltaY > 0) down();
            else if (viewport.scrollTop > 0) stopScroll();
        };
        // Listy 的滚动条是 holder 的兄弟节点，拖动时在区域外也会继续收到 pointermove。
        const drag = (event: PointerEvent) => {
            if (event.target instanceof Element && event.target.closest('[class*="-scrollbar-vertical"]')) {
                const move = () => {
                    manualReturn.current = true;
                };
                const release = () => {
                    window.removeEventListener('pointermove', move);
                    window.removeEventListener('pointerup', release);
                    window.removeEventListener('pointercancel', release);
                };
                move();
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', release);
                window.addEventListener('pointercancel', release);
                endDrag = release;
            }
        };
        let endDrag: (() => void) | undefined;
        region.addEventListener('pointerdown', drag, true);
        viewport.addEventListener('wheel', onWheel, { passive: true, capture: true });
        return () => {
            observer.disconnect();
            region.removeEventListener('keydown', onKey);
            viewport.removeEventListener('scroll', onScroll);
            cancelAnimationFrame(animation);
            cancelAnimationFrame(frame);
            if (initialized) {
                // 零高度或列表已卸载时，DOM 的 0/0 不代表用户回底。沿用最后一次有效测量。
                remember();
                savePosition(conversationKey, following.current ? undefined : reading);
            }
            endDrag?.();
            region.removeEventListener('pointerdown', drag, true);
            viewport.removeEventListener('wheel', onWheel, true);
            scrollRef.current = null;
        };
    }, [nodes, conversationKey, stopScroll, scrollToBottom]);

    return {
        latest,
        host,
        height,
        ready: !!nodes,
        overflow,
        current,
        listRef,
        scrollRef,
        stopScroll,
        scrollToBottom,
        isAtBottom
    };
}
