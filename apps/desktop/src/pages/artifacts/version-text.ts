/** textarea 将 CRLF 与 CR 统一为 LF，选区转回原始偏移后再替换，保留其余字节。 */
export function originalRange(source: string, start: number, end: number) {
    let at = 0;
    let offset = 0;
    const locate = (target: number) => {
        while (at < source.length && offset < target) {
            if (source[at] === '\r' && source[at + 1] === '\n') at++;
            at++;
            offset++;
        }
        return at;
    };
    return { start: locate(start), end: locate(end) };
}

export function replaceRange(source: string, range: { start: number; end: number }, replacement: string) {
    const newline = source.match(/\r\n|\r|\n/)?.[0] ?? '\n';
    return source.slice(0, range.start) + replacement.replace(/\r\n|\r|\n/g, newline) + source.slice(range.end);
}

/** 首尾相同的行先排除，大跨度按块展示，限制最长公共子序列表格大小。 */
export function changes(before: string, after: string) {
    const a = before.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) ?? [];
    const b = after.match(/[^\r\n]*(?:\r\n|\n|\r)|[^\r\n]+$/g) ?? [];
    let i = 0,
        j = 0;
    while (i < a.length && a[i] === b[i]) {
        i++;
        j++;
    }
    while (a.length > i && b.length > j && a.at(-1) === b.at(-1)) {
        a.pop();
        b.pop();
    }
    const width = b.length - j + 1,
        origin = i;
    const table = (a.length - i + 1) * width <= 250000 ? new Uint32Array((a.length - i + 1) * width) : undefined;
    const index = (x: number, y: number) => (x - origin) * width + y - origin;
    if (table) {
        for (let x = a.length - 1; x >= i; x--)
            for (let y = b.length - 1; y >= j; y--) {
                table[index(x, y)] =
                    a[x] === b[y]
                        ? 1 + table[index(x + 1, y + 1)]
                        : Math.max(table[index(x + 1, y)], table[index(x, y + 1)]);
            }
    }
    const lines: string[] = [];
    let removed = 0,
        added = 0;
    const push = (prefix: string, line: number, value: string) => {
        if (lines.length < 300)
            lines.push(
                prefix +
                    ' ' +
                    (line + 1) +
                    ' │ ' +
                    value.replace(/\r\n$|[\r\n]$/, (m) => (m === '\r\n' ? ' ↵ CRLF' : m === '\r' ? ' ↵ CR' : ' ↵'))
            );
    };
    while (i < a.length || j < b.length) {
        if (table && i < a.length && a[i] === b[j]) {
            i++;
            j++;
        } else if (i < a.length && (j === b.length || !table || table[index(i + 1, j)] >= table[index(i, j + 1)])) {
            push('−', i, a[i++]);
            removed++;
        } else {
            push('+', j, b[j++]);
            added++;
        }
    }
    return { lines, removed, added, block: !table };
}

export interface ArtifactSuggestion {
    text: string;
    version: string;
    original: string;
    start?: number;
    end?: number;
}

/** 来自消息的引用仅作定位，必须逐字核对来源版本与 UTF-16 选区，禁止在相似位置猜测替换。 */
export function suggestedEdit(suggestion: ArtifactSuggestion, version: string, base: string, current: string) {
    if (!version || suggestion.version !== version) throw new Error('引用版本已失效，请重新引用');
    const { start, end, original, text } = suggestion;
    if (!text.trim() || text.includes('\0')) throw new Error('建议内容为空或包含无效字符');
    if (start === undefined && end === undefined) {
        if (base !== original) throw new Error('引用原文与版本不符，请重新引用');
        return { range: { start: 0, end: base.length }, value: text };
    }
    if (
        start === undefined ||
        end === undefined ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end <= start ||
        end > base.length ||
        base.slice(start, end) !== original
    )
        throw new Error('选区与原文不符，请重新选择');
    if (base !== current) throw new Error('原文件已变化，请在当前版本重新选择，避免覆盖其他段落');
    return { range: { start, end }, value: text };
}
