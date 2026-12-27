import { expect, it } from 'vitest';

import {
    earlierStart,
    initialHistory,
    savePosition,
    visibleRows
} from '@/pages/home/components/ChatTranscript/history';

const history = Array.from({ length: 500 }, (_, i) => ({
    id: String(i),
    role: i % 2 ? ('assistant' as const) : ('user' as const)
}));

it('首次只展示最近消息，向前翻完后没有遗漏或重复', () => {
    let end = history.length;
    const rows = [];
    expect(earlierStart(history)).toBe(460);
    while (end) {
        const start = earlierStart(history, end);
        expect(start).toBeLessThan(end);
        rows.unshift(...history.slice(start, end));
        end = start;
    }
    expect(rows).toEqual(history);
    expect(earlierStart([])).toBe(0);
});

it('分页不能截断一轮中的审批、提问和原始请求', () => {
    const messages = [
        ...history.slice(0, 21),
        ...Array.from({ length: 80 }, (_, i) => ({ id: 'tool-' + i, role: 'assistant' as const }))
    ];
    expect(earlierStart(messages)).toBe(20);
    expect(earlierStart(messages, 20)).toBe(0);
});

it('切回会话保留阅读位置，回滚后找不到原消息则回到最新一页', () => {
    const saved = { firstId: '380', anchorId: '435', offset: -52 };
    savePosition('one', saved);
    expect(initialHistory('one', history)).toEqual({ start: 380, saved });
    expect(initialHistory('two', history)).toEqual({ start: 460 });
    expect(initialHistory('one', history.slice(0, 400))).toEqual({ start: 360 });
    savePosition('one');
    expect(initialHistory('one', history)).toEqual({ start: 460 });
});

it('仅缓存最近 50 个会话的阅读位置', () => {
    for (let i = 0; i <= 50; i++) savePosition('item' + i, { firstId: '0', anchorId: '1', offset: 0 });
    expect(initialHistory('item0', history).saved).toBeUndefined();
    expect(initialHistory('item1', history).saved).toBeDefined();
});

it('历史分段后流式消息仍归属于最近的用户轮次，原数据不截断', () => {
    const rows = visibleRows(history, 460);
    expect(rows).toHaveLength(40);
    expect(rows.map((row) => row.turnId).slice(-4)).toEqual(['496', '496', '498', '498']);
    expect(rows.filter((row) => row.isLast)).toHaveLength(1);
    expect(history).toHaveLength(500);
});

it('侧栏命中优先于已保存的阅读位置，失效命中恢复原位置', () => {
    const saved = { firstId: '380', anchorId: '400', offset: 5 };
    savePosition('jump', saved);
    const range = initialHistory('jump', history, '20');
    expect(range.locating).toBe(true);
    expect(range.start).toBe(0);
    expect(range.end).toBe(42);
    expect(range.saved).toBeUndefined();
    expect(initialHistory('jump', history, 'gone').saved).toEqual(saved);
    savePosition('jump');
});

it('同轮多条助手消息跨过渲染组边界，仅最后一条承载成果', () => {
    const rows = [
        ...Array.from({ length: 31 }, (_, i) => ({ id: String(i), role: 'user' as const })),
        { id: 'a', role: 'assistant' as const },
        { id: 'b', role: 'assistant' as const },
        { id: 'next', role: 'user' as const }
    ];
    expect(visibleRows(rows, 0, 32).at(-1)?.endsTurn).toBe(false);
    expect(
        visibleRows(rows, 0)
            .filter((r) => r.endsTurn)
            .map((r) => [r.message.id, r.turnId])
    ).toEqual([['b', '30']]);
});
