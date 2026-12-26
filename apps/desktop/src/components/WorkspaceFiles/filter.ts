import type { ArtifactEntry } from '@zhuixun/shared';

export interface ArtifactFilters {
    query?: string;
    favorite?: boolean;
    projectId?: string;
    taskId?: string;
    extension?: string;
    days?: number;
}

/** 展示名可独立修改，文件类型始终取自实际路径。 */
export function fileExtension(entry: ArtifactEntry) {
    return entry.reference.path.match(/[^/\\]\.(\w+)$/)?.[1]?.toLowerCase() ?? '无扩展名';
}

/** 同时匹配文件原名、登记名、展示名和会话，避免搜索到目录中的无关关键词。 */
export function filterArtifacts(entries: ArtifactEntry[], filters: ArtifactFilters, now: number) {
    const query = filters.query?.trim().toLowerCase();
    return entries.filter((entry) => {
        if (filters.favorite && !entry.favorite) return false;
        if (filters.projectId && filters.projectId !== entry.projectId && filters.projectId !== entry.linkedProjectId)
            return false;
        if (filters.taskId && filters.taskId !== entry.taskId) return false;
        if (filters.extension && filters.extension !== fileExtension(entry)) return false;
        if (filters.days && entry.updatedAt < now - filters.days * 86400000) return false;
        return (
            !query ||
            [
                entry.title,
                entry.reference.name,
                entry.reference.path.split(/[/\\]/).at(-1),
                entry.conversationTitle,
                entry.taskId
            ].some((value) => value?.toLowerCase().includes(query))
        );
    });
}

// 同一会话反复交付相同路径只展示最新登记，其他会话的同名文件仍须独立授权。
export function groupFiles(
    entries: ArtifactEntry[],
    project: string | null,
    scope: 'project' | 'recent' | 'all',
    now: number
) {
    const seen = new Set<string>();
    return entries.filter((e) => {
        if (scope === 'project' && (e.projectId ?? null) !== project && !(project && e.linkedProjectId === project))
            return false;
        if (scope === 'recent' && now - e.updatedAt > 7 * 86400000) return false;
        const key = JSON.stringify([e.conversationId, e.reference.path]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
