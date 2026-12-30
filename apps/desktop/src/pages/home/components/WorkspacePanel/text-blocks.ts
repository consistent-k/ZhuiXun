/** 大文件按段渲染，避免每行各建一对元素；链接指向的行单独成段，便于定位与高亮。 */
export function textBlocks(text: string, target?: number) {
    const lines = text.split(/\r\n?|\n/);
    // 自动折行时行号必须随整行一起增高，大文件仍按块展示以限制 DOM 数量。
    if (lines.length <= 3000 && text.length <= 100000)
        return lines.map((body, i) => ({ line: i + 1, numbers: String(i + 1), body }));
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
