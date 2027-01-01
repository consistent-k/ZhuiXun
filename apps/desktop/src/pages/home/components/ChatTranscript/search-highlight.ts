// 高亮与命中行同生共灭。虚拟行重挂只重新标记，不再次发起定位。
export function mountHighlight(row: HTMLElement, query: string) {
    if (!query || !CSS.highlights) return;
    let current: Highlight | undefined;
    const paint = () => {
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        const term = query.toLowerCase();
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
            }
            node = walker.nextNode();
        }
        current = marks;
        CSS.highlights.set('chat-result', marks);
    };
    paint();
    const observer = new MutationObserver(paint);
    observer.observe(row, { subtree: true, characterData: true, childList: true });
    return () => {
        observer.disconnect();
        if (CSS.highlights.get('chat-result') === current) CSS.highlights.delete('chat-result');
    };
}

export function firstMatch(row: HTMLElement) {
    const range = CSS.highlights?.get('chat-result')?.values().next().value;
    if (range && row.contains(range.startContainer)) return range.startContainer.parentElement;
}
