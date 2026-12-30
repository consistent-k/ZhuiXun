import { expect, it } from 'vitest';

import {
    earlierStart,
    initialHistory,
    savePosition,
    visibleRows
} from '@/pages/home/components/ChatTranscript/history';
import { around, laterEnd, liveStart } from '@/pages/home/components/ChatTranscript/window';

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
    // 恢复已读锚点和像素偏移，但不重新挂载之前翻开的全部 120 条消息。
    expect(initialHistory('one', history)).toEqual({ start: 396, end: 476, saved });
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

const heavy = history.slice(0, 12).map((row, i) => ({
    ...row,
    parts: i % 2 ? [{ type: 'text' as const, text: '段'.repeat(3100) }] : []
}));

it('长回复按完整轮次双向加载，搜索命中和历史正文保持完整', () => {
    expect(initialHistory('heavy', heavy).start).toBe(10);
    expect(liveStart(heavy)).toBe(0);
    const previous: string[] = [],
        next: string[] = [];
    for (let end = heavy.length; end > 0;) {
        const start = earlierStart(heavy, end);
        expect(start).toBe(end - 2);
        previous.unshift(...heavy.slice(start, end).map((m) => m.id));
        end = start;
    }
    for (let start = 0; start < heavy.length;) {
        const end = laterEnd(heavy, start);
        expect(end).toBe(start + 2);
        next.push(...heavy.slice(start, end).map((m) => m.id));
        start = end;
    }
    expect(previous).toEqual(next);
    expect(previous).toEqual(history.slice(0, 12).map((m) => m.id));
    expect(around(heavy, 5)).toEqual({ start: 4, end: 6 });
    expect(heavy[5].parts[0].text).toHaveLength(3100);
});

it('工具密集的超大单轮仍能完整展示，不拆开后续审批消息', () => {
    const rows = [
        ...history.slice(0, 3),
        { ...history[3], parts: Array.from({ length: 100 }, () => ({ type: 'step-start' as const })) },
        { ...history[5] }
    ];
    expect(earlierStart(rows)).toBe(2);
    expect(laterEnd(rows, 2)).toBe(5);
    expect(around(rows, 3)).toEqual({ start: 2, end: 5 });
});

it('恢复阅读位置时保留视口末尾跨轮露出的内容，避免重挂远处长回复', () => {
    const saved = { firstId: '0', anchorId: '3', lastVisibleId: '5', offset: -3000 };
    savePosition('resume', saved);
    const restored = initialHistory('resume', heavy);
    expect(restored.start).toBe(2);
    expect(restored.end).toBe(6);
    expect(restored.saved).toEqual(saved);
    savePosition('resume');
});

it('长推理也消耗历史分页预算', () => {
    const rows = heavy.map((row) => ({
        ...row,
        parts: row.parts.map((part) => ({ ...part, type: 'reasoning' as const }))
    }));
    expect(earlierStart(rows)).toBe(10);
    expect(laterEnd(rows, 0)).toBe(2);
});
it('恢复末行只露出下一条提问时延迟挂载长回复，继续翻页保留轮次关联', () => {
    savePosition('edge', { firstId: '0', anchorId: '3', lastVisibleId: '4', offset: -2000 });
    const rows = heavy.map((row, i) =>
        i === 5 ? { ...row, parts: [{ type: 'text' as const, text: 'x'.repeat(10000) }] } : row
    );
    const { start, end } = initialHistory('edge', rows);
    savePosition('edge');
    expect(end).toBe(5);
    expect(laterEnd(rows, end!)).toBe(6);
    expect(visibleRows(rows, start, 6).at(-1)?.turnId).toBe('4');
});
