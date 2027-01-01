import type { UIMessage } from 'ai';
import { expect, it } from 'vitest';

import { savePosition, restorePosition, messageRow } from '@/pages/home/components/ChatTranscript/history';
import { indexTurns, markerRanges, preview } from '@/pages/home/components/ChatTranscript/window';

const messages: UIMessage[] = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i),
    role: i % 2 ? 'assistant' : 'user',
    parts: []
}));

it('万条历史按提问索引，每个导航分组连续可达，尾轮和中间轮均可直接定位', () => {
    const { prompts, turns } = indexTurns(messages);
    expect(prompts).toHaveLength(5000);
    expect(prompts[turns[5001]]).toBe(5000);
    expect(prompts[turns[9999]]).toBe(9998);
    for (const height of [150, 526, 1024]) {
        const ranges = markerRanges(prompts.length, height);
        expect(ranges.length).toBeLessThanOrEqual(60);
        expect(ranges.flatMap(({ start, end }) => prompts.slice(start, end))).toEqual(prompts);
    }
    expect(markerRanges(2, 526)).toEqual([]);
    expect(markerRanges(3, 526)).toEqual([
        { start: 0, end: 1 },
        { start: 1, end: 2 },
        { start: 2, end: 3 }
    ]);
});
it('仅用户提问进入导航，预览不包含附件地址或内部推理', () => {
    expect(indexTurns([{ role: 'system' }, { role: 'user' }, { role: 'assistant' }, { role: 'assistant' }])).toEqual({
        prompts: [1],
        turns: [-1, 0, 0, 0]
    });
    expect(
        preview({
            ...messages[0],
            parts: [
                { type: 'reasoning', text: '内部' },
                { type: 'file', filename: '材料.pdf', url: 'private', mediaType: 'application/pdf' }
            ]
        })
    ).toBe('材料.pdf');
    expect(preview({ ...messages[0], parts: [{ type: 'text', text: '正文'.repeat(500) }] })).length(240);
});
it('虚拟行不依赖前一行挂载，连续回复只在末尾展示成果', () => {
    const rows = [messages[0], messages[1], messages[3], messages[4], messages[5]];
    const { prompts, turns } = indexTurns(rows);
    const rendered = rows.map((_, i) => messageRow(rows, i, prompts[turns[i]]));
    expect(rendered.filter((r) => r.endsTurn).map((r) => r.turnId)).toEqual(['0', '4']);
    expect(rendered[1].request).toBe(rows[0]);
    expect(rendered[3].lastReply).toBe(rows[4]);
    expect(rendered.filter((r) => r.isLast)).toHaveLength(1);
});
it('长回复内偏移按会话隔离，回滚或回底后忽略旧位置，只保留最近 50 份', () => {
    const saved = { anchorId: '400', offset: -700 };
    for (let i = 0; i <= 50; i++) savePosition(String(i), saved);
    expect(restorePosition('0', messages)).toBeUndefined();
    expect(restorePosition('1', messages)).toEqual(saved);
    expect(restorePosition('1', messages.slice(0, 400))).toBeUndefined();
    savePosition('1');
    expect(restorePosition('1', messages)).toBeUndefined();
});
