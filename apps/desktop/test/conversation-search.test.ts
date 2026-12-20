import { expect, it } from 'vitest';

import { conversationPattern, searchGroups } from '@/layouts/Sidebar/conversation-search';

it('按字面匹配并保留标题大小写和重复命中', () => {
    const pattern = conversationPattern('  [a]+.  ')!;
    expect('设计[A]+.及[a]+.'.split(pattern)).toEqual(['设计', '[A]+.', '及', '[a]+.', '']);
    expect(pattern.test('aaa!')).toBe(false);
});

it('空搜索恢复原分组，搜索时过滤空组并保留原顺序和归属', () => {
    const items = ['周报', '会议', '会议记录'].map((title, i) => ({ id: String(i), title, updatedAt: i }));
    const groups = [
        { key: 'project', items },
        { key: 'channel:a', items: items.slice(0, 1) }
    ];
    expect(searchGroups(groups, conversationPattern('  '))).toBe(groups);
    expect(searchGroups(groups, conversationPattern('会议'))).toEqual([{ key: 'project', items: items.slice(1) }]);
    expect(items).toHaveLength(3);
});

it('粘贴超长文本时不触发正则编译错误或误选前缀', () => {
    const query = '字'.repeat(100000);
    expect(conversationPattern(query)?.test(query.slice(0, 50))).toBe(false);
});

it('正文与标题命中合并到原分组，同一会话仅出现一次', () => {
    const items = ['周报', '会议', '其他'].map((title, i) => ({ id: String(i), title, updatedAt: i }));
    const bodyHits = new Map([
        ['0', true],
        ['1', true]
    ]);
    expect(searchGroups([{ key: 'demo', items }], conversationPattern('会议'), bodyHits)).toEqual([
        { key: 'demo', items: items.slice(0, 2) }
    ]);
});
