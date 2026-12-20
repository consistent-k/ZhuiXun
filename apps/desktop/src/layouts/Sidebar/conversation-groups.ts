import type { ConversationMeta } from '@/services/conversation';

export type ConversationLite = Pick<ConversationMeta, 'id' | 'title' | 'updatedAt' | 'projectId' | 'origin'>;
export interface ProjectLite {
    id: string;
    name: string;
}

export const UNGROUPED = '__ungrouped__';

export function groupConversations(conversations: readonly ConversationLite[], projects: readonly ProjectLite[]) {
    const groups = projects.map(({ id, name }) => ({
        key: id,
        name,
        isProject: true,
        items: [] as ConversationLite[]
    }));
    const byProject = new Map(groups.map((group) => [group.key, group.items]));
    const ungrouped: ConversationLite[] = [];
    groups.push({ key: UNGROUPED, name: '未分组', isProject: false, items: ungrouped });

    for (const conv of conversations) {
        if (conv.origin?.kind === 'channel') continue;
        // 跨设备导入或项目列表尚未加载时，原项目可能不在列表中。只调整展示，保留归属以便项目恢复。
        const items = (conv.projectId && byProject.get(conv.projectId)) || ungrouped;
        items.push(conv);
    }
    for (const group of groups) group.items.sort((a, b) => b.updatedAt - a.updatedAt);
    return groups;
}
