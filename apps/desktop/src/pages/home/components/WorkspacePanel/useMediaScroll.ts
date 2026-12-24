import { useLayoutEffect, useRef } from 'react';

import { readingPosition, rememberPosition } from './reading-state';

/** 图片解码或 PDF 页面渲染完成后才有滚动范围，提前写入的坐标会被浏览器截成零。 */
export function useMediaScroll(key: string, ready: boolean) {
    const viewport = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const element = viewport.current;
        if (!ready || !element) return;
        const position = readingPosition(key);
        element.scrollTo(position.left ?? 0, position.scroll ?? 0);
        const save = () => rememberPosition(key, { left: element.scrollLeft, scroll: element.scrollTop });
        element.addEventListener('scroll', save, { passive: true });
        let drag: { id: number; x: number; y: number; left: number; top: number } | undefined;
        const start = (event: PointerEvent) => {
            if (event.button !== 0 || !(event.target instanceof Element) || !event.target.matches('img,canvas')) return;
            element.setPointerCapture(event.pointerId);
            drag = {
                id: event.pointerId,
                x: event.clientX,
                y: event.clientY,
                left: element.scrollLeft,
                top: element.scrollTop
            };
        };
        const move = (event: PointerEvent) => {
            if (!drag || drag.id !== event.pointerId) return;
            element.scrollTo(drag.left + drag.x - event.clientX, drag.top + drag.y - event.clientY);
        };
        const end = () => {
            drag = undefined;
        };
        element.addEventListener('pointerdown', start);
        element.addEventListener('pointermove', move);
        element.addEventListener('lostpointercapture', end);
        return () => {
            element.removeEventListener('scroll', save);
            element.removeEventListener('pointerdown', start);
            element.removeEventListener('pointermove', move);
            element.removeEventListener('lostpointercapture', end);
        };
    }, [key, ready]);
    return viewport;
}
