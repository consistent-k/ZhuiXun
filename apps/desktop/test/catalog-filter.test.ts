import type { ConnectorApp, ConnectorConnection } from '@zhuixun/shared';
import { expect, it } from 'vitest';

import { filterCatalog } from '@/pages/skills/components/ConnectorPanel/catalog-filter';

const apps: ConnectorApp[] = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((id) => ({
    id,
    name: id,
    kind: 'mcp',
    auth: 'oauth',
    description: '',
    category: '',
    website: '',
    fields: [],
    examples: ['查找文档'],
    permissions: ['读取日程']
}));
const links: ConnectorConnection[] = apps.map(({ id }) => ({
    id,
    enabled: true,
    configured: id !== 'beta',
    status: 'disconnected',
    toolCount: 0
}));
links[2].status = 'failed';
links[3].status = 'connected';
links[4].status = 'disabled';
links[4].cleanupPending = true;
it('按能力与权限检索，需处理排除从未配置的应用', () => {
    expect(filterCatalog(apps, links, ' 查找文档 ', '需处理').map((a) => a.id)).toEqual(['alpha', 'gamma', 'epsilon']);
    expect(filterCatalog(apps, links, '读取日程', '已连接')).toEqual([apps[3]]);
    expect(filterCatalog(apps, links, 'BETA', '全部')).toEqual([apps[1]]);
});
