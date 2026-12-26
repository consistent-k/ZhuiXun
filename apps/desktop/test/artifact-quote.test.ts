import { expect, it } from 'vitest';

import { citationDisplay, locateExcerpt, readSourceText, quotePrompt, singleQuote } from '@/chat/file-citation';

const source = {
    title: '原报告',
    file: '报告.md',
    conversation: '周报',
    source: 'session.' + 'a'.repeat(64),
    turn: 'request',
    version: 'v1',
    selection: { start: 3, end: 5 },
    content: '正文',
    task: 't'
};
it('只把可核对的单文件回答带回编辑器', () => {
    const prompt = quotePrompt('改写', [source]);
    expect(singleQuote(prompt)).toEqual({
        id: source.source,
        original: source.content,
        start: 3,
        end: 5,
        version: 'v1'
    });
    expect(singleQuote(quotePrompt('分析', [source, source]))).toBeUndefined();
    expect(singleQuote(prompt + prompt)).toBeUndefined();
    expect(singleQuote(prompt.replace('正文', '篡改后的正文'))).toBeUndefined();
    expect(singleQuote(prompt.replace(source.source, '../file'))).toBeUndefined();
});
it('选区核对按 UTF-16 原文位置，拒绝已变化或重复的片段', () => {
    const text = '🍎\r\n正文\r\n正文';
    const item = { id: 'a', excerpt: '正文' };
    expect(() => locateExcerpt(text, item)).toThrow();
    expect(locateExcerpt(text, { ...item, range: { start: 4, end: 6 } })).toEqual({
        text: '正文',
        range: { start: 4, end: 6 }
    });
    expect(() => locateExcerpt(text, { ...item, range: { start: 3, end: 5 } })).toThrow();
    expect(locateExcerpt(text, { id: 'a' })).toEqual({ text });
});
it('新任务明确登记新文件，与聊天建议分开', () => {
    const goal = quotePrompt('新建报告', [source], true);
    expect(goal).toContain('register_artifact');
    expect(singleQuote(goal)).toBeUndefined();
});
it('含 BOM 的原文与版本核对使用相同偏移', async () => {
    const text = '\uFEFF正文';
    const read = await readSourceText(new Blob([text]));
    expect(read).toBe(text);
    expect(locateExcerpt(read, { id: 'a', excerpt: '正文' }).range).toEqual({ start: 1, end: 3 });
});

it('引用历史只展示发送快照，非标准消息保留原文', () => {
    const prompt = quotePrompt('对比', [source, source]);
    expect(citationDisplay(prompt)).toEqual({
        instruction: '对比',
        files: Array(2).fill({ title: source.title, content: source.content })
    });
    expect(citationDisplay(prompt + '其他文字')).toBeUndefined();
    expect(citationDisplay('普通聊天')).toBeUndefined();
});
