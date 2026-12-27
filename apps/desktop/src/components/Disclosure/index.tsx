import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { useReducedMotion } from '@/hooks/useReducedMotion';
import { motion } from '@/theme/motion';

/** 按当前可见高度接续动画；关闭后卸载正文，避免历史工具输出持续占用渲染资源。 */
export default function Disclosure({
    open,
    children,
    instant
}: {
    open: boolean;
    children: ReactNode;
    instant?: boolean;
}) {
    // 查找命中时，父层在布局阶段就要测量文本位置，不能等展开动画结束。
    const reduced = useReducedMotion() || instant;
    const [present, setPresent] = useState(open);
    const element = useRef<HTMLDivElement>(null);
    const animation = useRef<Animation | null>(null);
    const content = useRef<HTMLDivElement>(null);
    // 从关闭切到打开时在本次渲染派生挂载状态，避免 effect 再触发一轮绘制。
    if (open && !present) setPresent(true);
    if (reduced && !open && present) setPresent(false);
    useLayoutEffect(() => {
        const node = element.current;
        if (!node) {
            animation.current?.cancel();
            animation.current = null;
            return;
        }
        // 先取当前画面再取消旧动画，快速反复点击也不会从头跳变。
        const from = animation.current || !open ? node.getBoundingClientRect().height : 0;
        const opacity = animation.current ? Number(getComputedStyle(node).opacity) : open ? 0.6 : 1;
        animation.current?.cancel();
        if (reduced) {
            animation.current = null;
            return;
        }
        const frames = () => [
            { height: `${from}px`, opacity },
            { height: `${open ? (content.current?.getBoundingClientRect().height ?? 0) : 0}px`, opacity: open ? 1 : 0 }
        ];
        const next = node.animate(frames(), { duration: motion.normal, easing: motion.easing, fill: 'both' });
        animation.current = next;
        // 展开中内容继续到达或内层展开时更新终点，结束时不突然跳高。
        const observer = new ResizeObserver(() => {
            if (open && next.playState === 'running' && next.effect instanceof KeyframeEffect) {
                next.effect.setKeyframes(frames());
            }
        });
        if (open && content.current) observer.observe(content.current);
        next.onfinish = () => {
            observer.disconnect();
            // React 可能在下一帧才卸载正文。提前 cancel 会丢掉零高度终帧，
            // 让工具详情闪回自然高度，同时误触发聊天区的跟随滚动。
            if (!open) {
                setPresent(false);
                return;
            }
            next.cancel();
            animation.current = null;
        };
        return () => {
            // 下一次 effect 需要读取旧动画的当前高度，故此处仅移除完成回调。
            next.onfinish = null;
            observer.disconnect();
        };
    }, [open, present, reduced]);
    useLayoutEffect(() => () => animation.current?.cancel(), []);
    return present ? (
        <div ref={element} className="motion-disclosure" inert={!open} aria-hidden={!open}>
            <div ref={content} className="motion-disclosure-content">
                {children}
            </div>
        </div>
    ) : null;
}
