/** 大文件按段渲染，避免每行各建一对元素；链接指向的行单独成段，便于定位与高亮。 */
export function textBlocks(text: string, target?: number) {
    const lines = text.split(/\r\n?|\n/);
    const blocks = [];
    const anchor = target && Number.isInteger(target) && target > 0 ? target - 1 : -1;
    for (let start = 0; start < lines.length;) {
        const end =
            start === anchor ? start + 1 : Math.min(start + 256, lines.length, anchor > start ? anchor : Infinity);
        const rows = lines.slice(start, end);
        blocks.push({
            line: start + 1,
            numbers: rows.map((_, i) => start + i + 1).join('\n'),
            body: rows.join('\n')
        });
        start = end;
    }
    return blocks;
}
