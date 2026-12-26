import { expect, it } from 'vitest';

import { changes, originalRange, replaceRange, suggestedEdit } from '@/components/WorkspaceFiles/version-text';

it('CRLF 选区转回原文，应用助手建议保留其余字符', () => {
    const base = '标题\r\n正文\r\n尾段';
    const offsets = originalRange(base, 3, 5);
    expect(offsets).toEqual({ start: 4, end: 6 });
    const suggestion = { text: '改写\n增加', version: 'v1', original: '正文', ...offsets };
    const edit = suggestedEdit(suggestion, 'v1', base, base);
    const next = replaceRange(base, edit.range, edit.value);
    expect(next).toBe('标题\r\n改写\r\n增加\r\n尾段');
    expect(changes(base, next)).toMatchObject({ added: 2, removed: 1 });
});

it('防止旧建议、失效选区或历史选区覆盖当前正文', () => {
    const base = '甲乙丙';
    const suggestion = { text: '修订', version: 'v1', original: '乙', start: 1, end: 2 };
    expect(() => suggestedEdit(suggestion, 'v2', base, base)).toThrow();
    expect(() => suggestedEdit(suggestion, 'v1', base, '甲乙丁')).toThrow();
    for (const patch of [
        { original: '丙' },
        { start: undefined },
        { end: 4 },
        { start: -1 },
        { end: 1.4 },
        { text: '\0' }
    ])
        expect(() => suggestedEdit({ ...suggestion, ...patch }, 'v1', base, base)).toThrow();
    expect(suggestedEdit({ text: '新', version: 'v1', original: base }, 'v1', base, base)).toMatchObject({
        range: { start: 0, end: 3 }
    });
});

it('大差异限制内存和渲染行数', () => {
    const diff = changes('旧\n'.repeat(2000), '新\n'.repeat(2000));
    expect(diff).toMatchObject({ block: true, removed: 2000, added: 2000 });
    expect(diff.lines).toHaveLength(300);
});
