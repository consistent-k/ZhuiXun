import type { ConnectorApp, ConnectorConnection } from '@zhuixun/shared';

export function filterCatalog(apps: ConnectorApp[], connections: ConnectorConnection[], query: string, filter: string) {
    const term = query.trim().toLowerCase();
    const byId = new Map(connections.map((item) => [item.id, item]));
    return apps.filter((app) => {
        const link = byId.get(app.id);
        if (filter === '已连接' && link?.status !== 'connected') return false;
        if (
            filter === '需处理' &&
            !(link?.cleanupPending || link?.status === 'failed' || (link?.configured && link.status === 'disconnected'))
        )
            return false;
        return (
            !term ||
            [app.name, app.id, app.description, app.category, ...app.examples, ...app.permissions].some((field) =>
                field.toLowerCase().includes(term)
            )
        );
    });
}
