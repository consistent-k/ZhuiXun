import { useLayoutEffect, useState, type RefObject } from 'react';

interface ListViewport {
    viewport: HTMLElement;
    spacer: HTMLElement;
}

// ListyRef 没有公开滚动节点。优先从可见行向上确认占位层，避免把附加类或兄弟元素当作滚动区。
function resolveViewport(region: HTMLElement): ListViewport | undefined {
    const list = region.querySelector('.message-list');
    const row = list?.querySelector('[data-row-id]');
    if (!list || !row) return;
    for (const viewport of list.children) {
        if (!(viewport instanceof HTMLElement)) continue;
        const holder = Array.from(viewport.classList).some((name) => name.endsWith('-holder'));
        if (
            !holder &&
            !(viewport.contains(row) && ['hidden', 'auto', 'scroll'].includes(getComputedStyle(viewport).overflowY))
        )
            continue;
        const spacer = Array.from(viewport.children).find((child) => child.contains(row));
        if (spacer instanceof HTMLElement) return { viewport, spacer };
    }
}

export function useListViewport(host: RefObject<HTMLElement | null>, mounted: boolean) {
    const [nodes, setNodes] = useState<ListViewport>();
    // 视口卸载后立即丢弃旧节点，重新挂载时只向定位逻辑提供新节点。
    if (!mounted && nodes) setNodes(undefined);
    useLayoutEffect(() => {
        if (!mounted) return;
        const region = host.current!;
        const bind = () => {
            const result = resolveViewport(region);
            if (!result) return false;
            setNodes(result);
            return true;
        };
        if (bind()) return;
        // 只在未就绪时观察，避免每次流式更新或换行都重新绑定。
        console.warn('未找到 Listy 滚动容器，等待消息列表挂载');
        const observer = new MutationObserver(() => {
            if (bind()) observer.disconnect();
        });
        observer.observe(region, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, [host, mounted]);
    return mounted ? nodes : undefined;
}
