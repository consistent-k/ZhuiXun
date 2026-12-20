import { expect, it } from 'vitest';

import { groupConversations, UNGROUPED } from '@/layouts/Sidebar/conversation-groups';

it('原项目缺失的会话可在未分组找到，项目恢复后自动归位，渠道会话不重复出现', () => {
    const imported = Object.freeze({ id: 'a', title: '导入', updatedAt: 3, projectId: 'missing' });
    const rows = [
        { id: 'b', title: '默认', updatedAt: 1 },
        imported,
        { id: 'c', title: '项目', updatedAt: 2, projectId: 'known' },
        { id: 'd', title: '渠道', updatedAt: 4, origin: { kind: 'channel' as const, channelId: 'ch', imUserId: 'u' } }
    ];
    const known = { id: 'known', name: '已有' };
    const restored = { id: 'missing', name: '恢复' };
    const ids = (projects: (typeof known)[]) =>
        groupConversations(rows, projects).map(({ key, items }) => [key, items.map((item) => item.id)]);
    expect(ids([])).toEqual([[UNGROUPED, ['a', 'c', 'b']]]);
    expect(ids([known])).toEqual([
        ['known', ['c']],
        [UNGROUPED, ['a', 'b']]
    ]);
    expect(ids([restored, known])).toEqual([
        ['missing', ['a']],
        ['known', ['c']],
        [UNGROUPED, ['b']]
    ]);
});
