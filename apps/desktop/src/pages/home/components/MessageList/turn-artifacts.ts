import type { WorkspaceFileReference, WorkspaceSummary } from '@zhuixun/shared';

type RegisteredFile = Extract<WorkspaceFileReference, { kind: 'workspace' }>;

/** 仅成功的 register_artifact 会写入服务端轮次摘要。历史消息里的工具输出不能自行创建成果卡片。 */
export function registeredFiles(
    summary: Pick<WorkspaceSummary, 'conversationId' | 'turnId' | 'artifacts'> | undefined,
    conversationId: string | null | undefined,
    turnId: string
): RegisteredFile[] {
    if (
        !conversationId ||
        summary?.conversationId !== conversationId ||
        summary.turnId !== turnId ||
        !Array.isArray(summary.artifacts)
    )
        return [];
    const files = new Map<string, RegisteredFile>();
    for (const file of summary.artifacts) {
        if (
            file?.kind !== 'workspace' ||
            file.turnId !== turnId ||
            typeof file.path !== 'string' ||
            !file.path.trim() ||
            typeof file.name !== 'string' ||
            !file.name.trim()
        )
            continue;
        // 只传递定位字段，重新打开时由后端校验范围和权限。
        files.set(file.path, { kind: 'workspace', path: file.path, name: file.name, turnId });
    }
    return [...files.values()];
}
