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

/** 有界词法着色，保留原始字符，不向 DOM 注入标记。 */
export function codeTokens(body: string) {
    const pattern =
        /\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\b(?:if|else|try|catch|finally|while|for|of|from|import|export|default|var|let|const|return|async|await|function|class|type|interface|def|fn|func|true|false|null|undefined|new|throw|public|private|static|void|int|struct|enum|\d+)\b/g;
    const tokens: { offset: number; value: string; kind?: string }[] = [];
    let offset = 0;
    for (const match of body.matchAll(pattern)) {
        if (match.index > offset) tokens.push({ offset, value: body.slice(offset, match.index) });
        const value = match[0];
        const kind = value.startsWith('//') ? 'comment' : /^["']/.test(value) ? 'string' : 'keyword';
        tokens.push({ offset: match.index, value, kind });
        offset = match.index + value.length;
        if (tokens.length >= 3000) break;
    }
    if (offset < body.length) tokens.push({ offset, value: body.slice(offset) });
    return tokens;
}
