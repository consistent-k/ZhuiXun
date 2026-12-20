import type { UIMessage } from 'ai';
import { expect, it } from 'vitest';

import { replyErrorHint } from '@/chat/replyError';
import { prepareRevision, versions } from '@/chat/revisions';
import { around, searchMessages } from '@/pages/home/components/ChatTranscript/search';

const q: UIMessage = { id: 'q', role: 'user', parts: [{ type: 'text', text: '问题 ABC' }] };
const a: UIMessage = {
    id: 'a',
    role: 'assistant',
    parts: [
        { type: 'reasoning', text: '内部' },
        { type: 'text', text: '答案' }
    ]
};
const file = { type: 'file', filename: '文档.PDF', mediaType: 'application/pdf', url: 'private' } as const;
it('搜索正文和附件名，忽略推理、地址和历史版本', () => {
    const rows = [q, a, { ...q, parts: [file], metadata: { replyVersions: [{ question: '历史', answer: '旧版' }] } }];
    expect(searchMessages(rows, '  abc ')).toEqual([0]);
    expect(searchMessages(rows, '文档.pdf')).toEqual([2]);
    expect(searchMessages(rows, ' ')).toEqual([0, 2]);
    for (const s of ['内部', 'private', '旧版']) expect(searchMessages(rows, s)).toEqual([]);
});
it('定位时完整挂载命中轮次，窗口边界不切断回答', () => {
    const rows = Array.from({ length: 500 }, (_, i) => (i % 3 ? a : q));
    for (const index of [0, 12, 120, 499]) {
        const { start, end } = around(rows, index);
        expect(start).toBeLessThanOrEqual(index);
        expect(end).toBeGreaterThan(index);
        expect(rows[start].role).toBe('user');
        if (end < rows.length) expect(rows[end].role).toBe('user');
        expect(end - start).toBeLessThan(48);
    }
});
it('编辑保留可见问答，去重并跳过损坏版本，不修改原文', () => {
    const edited = prepareRevision(
        [{ ...q, metadata: { replyVersions: [null, {}, { answer: 1 }] } }, a],
        'a',
        ' 新问题 '
    )!;
    expect(versions(edited)).toEqual([{ question: '问题 ABC', answer: '答案' }]);
    expect(edited.parts).toEqual([{ type: 'text', text: '新问题' }]);
    expect(versions(q)).toEqual([]);
    expect(versions(prepareRevision([{ ...q, metadata: edited.metadata }, a], 'a'))).toHaveLength(1);
});
it('拒绝旧轮次、附件编辑、命令和工具回答替换', () => {
    expect(prepareRevision([q, a, { ...q, id: 'q2' }, { ...a, id: 'a2' }], 'a')).toBeUndefined();
    expect(prepareRevision([{ ...q, parts: [file] }, a], 'a', '修改')).toBeUndefined();
    expect(prepareRevision([q, a], 'a', ' /new')).toBeUndefined();
    for (const part of [
        file,
        { type: 'dynamic-tool', toolCallId: 'id', toolName: 'Read', state: 'input-available', input: {} } as const
    ])
        expect(prepareRevision([q, { ...a, parts: [...a.parts, part] }], 'a')).toBeUndefined();
});
it.each([
    ['Failed to fetch', '网络'],
    ['401 Unauthorized', '密钥'],
    ['429 insufficient_quota', '额度'],
    ['rate_limit', '频繁'],
    ['context_length_exceeded', '/compact'],
    ['ETIMEDOUT', '超时']
])('错误提示 %s', (detail, hint) => {
    expect(replyErrorHint(detail)).toContain(hint);
    expect(replyErrorHint('unknown')).toBe('');
});
