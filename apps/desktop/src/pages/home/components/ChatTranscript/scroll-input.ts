// rc-virtual-list 自己在 holder 的冒泡阶段拦截 wheel 并 preventDefault，
// 仅在跟随逻辑中忽略事件仍会滚动外层。捕获阶段把缩放和内层滚动留给浏览器。
export function innerConsumesWheel(event: WheelEvent, viewport: HTMLElement) {
    if (event.ctrlKey || event.shiftKey || !event.deltaY) return true;
    for (let node = event.target; node instanceof Element && node !== viewport; node = node.parentElement) {
        if (node.scrollHeight <= node.clientHeight) continue;
        const style = getComputedStyle(node);
        if (!['auto', 'scroll', 'overlay'].includes(style.overflowY || style.overflow)) continue;
        if (event.deltaY < 0 ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight - 1)
            return true;
        if (['contain', 'none'].includes(style.overscrollBehaviorY)) return true;
    }
    return false;
}
