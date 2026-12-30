import type { UIMessage } from 'ai';

import { around, earlierStart, laterEnd, type HistoryRow } from './window';

export { earlierStart } from './window';

type Row = Pick<UIMessage, 'id'> & HistoryRow;
interface Position {
    firstId: string;
    endId?: string;
    lastVisibleId?: string;
    anchorId: string;
    offset: number;
}

// 仅保存消息标识和视口偏移，不在缓存中持有会话正文。
const positions = new Map<string, Position>();

export function savePosition(key: string, position?: Position) {
    positions.delete(key);
    if (position) positions.set(key, position);
    if (positions.size > 50) positions.delete(positions.keys().next().value!);
}

export function initialHistory(
    key: string,
    messages: readonly Row[],
    targetId?: string
): { start: number; end?: number; saved?: Position; locating?: boolean } {
    // 侧栏显式跳转优先于上次阅读位置；目标失效时仍按常规历史恢复。
    const index = targetId ? messages.findIndex((message) => message.id === targetId) : -1;
    if (index >= 0) return { ...around(messages, index), saved: undefined, locating: true };
    const saved = positions.get(key);
    if (saved) {
        const start = messages.findIndex((m) => m.id === saved.firstId);
        // 回滚后原阅读行可能已经消失，此时直接展示最新历史。
        const anchor = messages.findIndex((m) => m.id === saved.anchorId);
        if (start >= 0 && anchor >= start) {
            const end = saved.endId ? messages.findIndex((m) => m.id === saved.endId) : -1;
            // 曾经翻开多页时只恢复锚点附近的内容，避免切回来时又同步渲染整份历史。
            const from = Math.max(start, earlierStart(messages, anchor + 1));
            // 锚点靠近长回复末尾时，必须同时恢复视口下方已露出的消息，否则浏览器会钳制滚动位置。
            const last = saved.lastVisibleId ? messages.findIndex((m) => m.id === saved.lastVisibleId) : -1;
            // 视口只露出下一轮提问时不预挂其长回复。若已露出回复，保留同轮后续审批。
            let required = last + 1;
            if (last > anchor && messages[last].role !== 'user') {
                while (required < messages.length && messages[required].role !== 'user') required++;
            }
            const until = Math.min(
                end > anchor ? end : messages.length,
                Math.max(laterEnd(messages, anchor), required)
            );
            return { start: from, saved, end: until < messages.length ? until : undefined };
        }
    }
    return { start: earlierStart(messages), saved: undefined };
}

/** 只遍历可见区一次，流式消息也能关联本轮请求，无需逐条查找持久化历史。 */
export function visibleRows<T extends Row>(messages: readonly T[], start: number, limit = messages.length) {
    const rows = [];
    let turnId: string | undefined;
    for (let i = start; i < Math.min(messages.length, limit); i++) {
        const message = messages[i];
        if (message.role === 'user') turnId = message.id;
        rows.push({
            message,
            turnId,
            isLast: i === messages.length - 1,
            // 以完整消息序列判断轮末，避免跨渲染批次时重复展示交付物。
            endsTurn: message.role === 'assistant' && (!messages[i + 1] || messages[i + 1].role === 'user'),
            request: message.role === 'assistant' && messages[i - 1]?.role === 'user' ? messages[i - 1] : undefined,
            lastReply: message.role === 'user' && i === messages.length - 2 ? messages[i + 1] : undefined
        });
    }
    return rows;
}

/** 只在历史被截短时重新寻找批次起点，正常流式追加不需要逐 token 向前扫描。 */
export function historyStart(messages: readonly Row[], first: number) {
    return first === 0 || (first < messages.length && messages[first].role === 'user') ? first : earlierStart(messages);
}

export function generationPhase(last?: Pick<UIMessage, 'role' | 'parts'>) {
    // 新一步等待响应时，上一段已结束的推理或工具结果不能继续充当运行状态。
    if (last?.role === 'assistant') {
        const part = last.parts.at(-1);
        if (part?.type === 'reasoning' && part.state !== 'done') return '正在推理';
        if (part?.type === 'text' && part.text && part.state !== 'done') return '正在回复';
        if (part && 'toolCallId' in part) {
            if (part.state === 'input-streaming') return '正在准备工具参数';
            if (part.state === 'input-available' || (part.state === 'approval-responded' && part.approval.approved))
                return '正在执行工具';
        }
    }
    return '等待模型响应';
}

/** 固定在原消息下标上分组。向前翻页时已有行的 React 父节点不变，滚动锚点和展开状态都能保留。 */
export function rowGroups<T extends Row>(messages: readonly T[], start: number, limit = messages.length) {
    const groups = [];
    const rows = visibleRows(messages, start, limit);
    const size = 32;
    for (let i = 0; i < rows.length;) {
        const key = Math.floor((start + i) / size);
        const end = (key + 1) * size - start;
        groups.push({ key, rows: rows.slice(i, end) });
        i = end;
    }
    return groups;
}
