class NumericLiteral {
    source: string;
    constructor(source: string) {
        this.source = source;
    }
}

export interface JsonNode {
    key: string;
    title: string;
    children?: JsonNode[];
}

/** 限制结构化视图节点数量，过大或异常的文档仍可按原文阅读。 */
export function jsonTree(text: string): JsonNode[] {
    let count = 0;
    function visit(label: string, value: unknown, depth: number): JsonNode {
        if (++count > 5000 || depth > 48) throw new Error('JSON 层级或节点过多');
        const key = String(count);
        if (value instanceof NumericLiteral) return { key, title: label + ' · ' + value.source };
        if (value === null || typeof value !== 'object') return { key, title: label + ' · ' + JSON.stringify(value) };
        const entries = Object.entries(value);
        const size = Array.isArray(value) ? '[' + entries.length + ']' : '{' + entries.length + '}';
        return {
            key,
            title: label + ' ' + size,
            children: entries.map(([name, item]) => visit(JSON.stringify(name), item, depth + 1))
        };
    }
    // 长整数 ID 和高精度小数必须保留源字面量，避免预览出现错误数值。
    const root = JSON.parse(text, (_key, value: unknown, context?: { source?: string }) => {
        if (typeof value !== 'number') return value;
        if (!context?.source) throw new Error('当前环境无法保留数字原文');
        return new NumericLiteral(context.source);
    });
    return [visit('$', root, 0)];
}

/** 保留命中节点的上级路径，键名命中时展示完整子树。 */
export function matchingTree(nodes: JsonNode[], query: string): JsonNode[] {
    const matches: JsonNode[] = [];
    for (const node of nodes) {
        if (node.title.toLowerCase().includes(query)) matches.push(node);
        else if (node.children) {
            const children = matchingTree(node.children, query);
            if (children.length) matches.push({ ...node, children });
        }
    }
    return matches;
}

/** 逗号分隔，支持转义双引号、引号内换行和末尾空列。 */
export function csvRows(text: string) {
    const records: string[][] = [];
    let row: string[] = [],
        field = '',
        quoted = false,
        closed = false,
        cells = 0;
    for (let i = 0; i <= text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === undefined) throw new Error('未闭合引号');
            if (c !== '"') field += c;
            else if (text[i + 1] === '"') {
                field += '"';
                i++;
            } else {
                quoted = false;
                closed = true;
            }
        } else if (c === ',' || c === '\r' || c === '\n' || c === undefined) {
            if (c === undefined && !closed && !row.length && !field) break;
            if (++cells > 100000 || row.length >= 100) throw new Error('表格过大');
            row.push(field);
            field = '';
            closed = false;
            if (c !== ',') {
                if (c === '\r' && text[i + 1] === '\n') i++;
                records.push(row);
                row = [];
            }
        } else if (closed) throw new Error('引号后存在非法字符');
        else if (c === '"' && !field) quoted = true;
        else field += c;
    }
    const [header = [], ...rows] = records;
    if (rows.some((item) => item.length !== header.length)) throw new Error('列数不一致');
    return { header, rows: rows.map((values, key) => ({ key, values })) };
}
