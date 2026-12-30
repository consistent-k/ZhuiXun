import type { SyntaxRange } from './syntax';

/** 搜索只记录命中行，避免常见字符导致数十万高亮节点。目录截取声明，不执行源文件。 */
export function sourceIndex(text: string, query: string, markdown: boolean) {
    const matches: number[] = [];
    const outline: { value: number; label: string }[] = [];
    const keyword = query.trim().toLowerCase();
    let fence = '';
    text.split(/\r\n?|\n/).forEach((line, i) => {
        if (keyword && line.toLowerCase().includes(keyword)) matches.push(i + 1);
        if (outline.length >= 500) return;
        const trimmed = line.trimStart().slice(0, 120);
        if (markdown) {
            // 围栏代码块中的 # 注释仍可搜索，但不可作为文档标题。
            const delimiter = trimmed.match(/^(`{3,}|~{3,})/)?.[0];
            if (fence) {
                if (delimiter?.startsWith(fence) && !trimmed.slice(delimiter.length).trim()) fence = '';
                return;
            }
            if (delimiter) {
                fence = delimiter;
                return;
            }
        }
        if (
            markdown
                ? /^#{1,6}\s/.test(trimmed)
                : /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:class|function|interface|enum|type|def|fn|struct|const|func)\s/.test(
                      trimmed
                  )
        )
            outline.push({ value: i + 1, label: i + 1 + ' · ' + trimmed });
    });
    return { matches, outline };
}

/** 大文件的搜索命中行会动态拆块，按归一化字符位置裁剪跨块的颜色范围。 */
export function splitSyntax(blocks: { body: string }[], ranges: SyntaxRange[]) {
    let start = 0,
        index = 0;
    return blocks.map(({ body }) => {
        const end = start + body.length;
        const parts: SyntaxRange[] = [];
        while (index < ranges.length && ranges[index].end <= start) index++;
        for (let i = index; i < ranges.length && ranges[i].start < end; i++) {
            const r = ranges[i];
            parts.push({
                start: Math.max(0, r.start - start),
                end: Math.min(body.length, r.end - start),
                kind: r.kind
            });
        }
        start = end + 1;
        return parts;
    });
}
