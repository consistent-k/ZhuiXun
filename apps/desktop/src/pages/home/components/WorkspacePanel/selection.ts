import { originalRange } from '@/components/WorkspaceFiles/version-text';

/** 跨代码块拖选时跳过行号列，以原文切片保留 CRLF 和空行。 */
export function selectedText(
    root: HTMLElement,
    text: string
): { text: string; range?: { start: number; end: number } } {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return { text: '' };
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return { text: '' };
    const position = (node: Node, offset: number) => {
        const element = node instanceof Element ? node : node.parentElement;
        const block = element?.closest('[data-line]');
        const body = block?.lastElementChild;
        if (!body || !body.contains(node)) return;
        const prefix = document.createRange();
        prefix.selectNodeContents(body);
        prefix.setEnd(node, offset);
        const line = Number(block?.getAttribute('data-line')) - 1;
        return normalizedOffset(text, line, prefix.toString().length);
    };
    const start = position(range.startContainer, range.startOffset);
    const end = position(range.endContainer, range.endOffset);
    if (start === undefined || end === undefined) return { text: selection.toString() };
    const rangeInSource = originalRange(text, start, end);
    return { text: text.slice(rangeInSource.start, rangeInSource.end), range: rangeInSource };
}

// 以归一化换行计算显示位置。只扫描到当前块，不为超长空行文件构建数组。
export function normalizedOffset(text: string, line: number, withinBlock: number) {
    if (line <= 0) return withinBlock;
    let extra = 0,
        count = 0;
    for (const match of text.matchAll(/\r\n?|\n/g)) {
        if (++count === line) return match.index + 1 - extra + withinBlock;
        extra += match[0].length - 1;
    }
    return withinBlock;
}
