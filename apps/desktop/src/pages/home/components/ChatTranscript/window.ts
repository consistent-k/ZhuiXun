import type { UIMessage } from 'ai';

export type HistoryRow = Pick<UIMessage, 'role'> & Partial<Pick<UIMessage, 'parts'>>;

// 同样是 40 条历史，长 Markdown 和密集工具记录的挂载成本可能相差一个数量级。
// 每次只统计邻近轮次的片段数和正文长度，不遍历工具输出，也不改变发送给模型的消息。
const maxParts = 64;
const maxChars = 4096;

function pageBoundary(messages: readonly HistoryRow[], edge: number, direction: -1 | 1, count: number) {
    let cursor = edge;
    let parts = 0;
    let chars = 0;
    // 先找整轮边界再决定是否接纳。首轮即便超出预算也完整显示，保证翻页始终前进。
    while (Math.abs(cursor - edge) < count && (direction < 0 ? cursor > 0 : cursor < messages.length)) {
        const previous = cursor;
        do {
            const row = messages[direction < 0 ? cursor - 1 : cursor];
            if (row.parts) {
                parts += row.parts.length;
                for (const part of row.parts)
                    if (part.type === 'text' || part.type === 'reasoning') chars += part.text.length;
            }
            cursor += direction;
        } while (cursor > 0 && cursor < messages.length && messages[cursor].role !== 'user');
        if (parts > maxParts || chars > maxChars) return previous === edge ? cursor : previous;
    }
    return cursor;
}

// 已挂载的消息无需重新解析。继续提问时只按原条数淘汰，避免一条长回复让上轮突然消失。
export function liveStart(messages: readonly HistoryRow[]) {
    let start = Math.max(0, messages.length - 40);
    while (start > 0 && messages[start].role !== 'user') start--;
    return start;
}

export function earlierStart(messages: readonly HistoryRow[], end = messages.length) {
    return pageBoundary(messages, end, -1, 40);
}

export function laterEnd(messages: readonly HistoryRow[], start: number) {
    return pageBoundary(messages, start, 1, 40);
}

// 从命中消息分别向前、向后计算，命中轮次的两半始终会同时挂载。
export function around(messages: readonly HistoryRow[], index: number) {
    return {
        start: pageBoundary(messages, index + 1, -1, 21),
        end: pageBoundary(messages, index, 1, 21)
    };
}
