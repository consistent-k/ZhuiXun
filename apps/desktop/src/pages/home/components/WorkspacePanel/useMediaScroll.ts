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
        return () => element.removeEventListener('scroll', save);
    }, [key, ready]);
    return viewport;
}
