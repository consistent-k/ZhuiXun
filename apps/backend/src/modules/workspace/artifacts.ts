import path from 'node:path';

import type { ArtifactEntry, ArtifactPatch } from '@zhuixun/shared';

import { getConversationStore, isValidConversationId } from '@/modules/conversations';
import { getProjectStore } from '@/modules/projects';
import { createLogger } from '@/platform/logging/index';

import { artifactId } from './artifact-id';
import { inspectFile, WorkspaceError } from './files';
import { updateWorkspace, mutateWorkspace, readWorkspace, type WorkspaceTurn } from './store';

const log = createLogger('Artifacts');

function* registered(id: string, turns: WorkspaceTurn[]) {
    for (const turn of turns) {
        const { conversationId, turnId, artifacts } = turn.summary;
        if (conversationId !== id) continue;
        for (const ref of artifacts) {
            if (ref.kind !== 'workspace' || ref.turnId !== turnId) continue;
            yield { key: artifactId(id, turnId, ref.path), turn, turnId, ref };
        }
    }
}

/** 从有效会话派生索引。无成果时不加载消息，列表不打开任何交付文件。 */
async function entriesFor(id: string): Promise<ArtifactEntry[]> {
    const { turns } = await readWorkspace(id);
    if (!turns.some((t) => t.summary.artifacts.length)) return [];
    const conversation = await getConversationStore().get(id);
    if (!conversation) return [];
    const valid = new Set(conversation.messages.filter((m) => m.role === 'user').map((m) => m.id));
    const entries: ArtifactEntry[] = [];
    for (const { key, turn, turnId, ref } of registered(id, turns)) {
        if (!valid.has(turnId)) continue;
        const display = turn.presentation[key];
        entries.push({
            id: key,
            linkedProjectId: display?.linkedProjectId,
            replacementId: turn.replacements[key],
            conversationId: id,
            conversationTitle: conversation.title,
            projectId: conversation.projectId,
            turnId,
            taskId: turn.taskId,
            updatedAt: turn.registeredAt[key],
            title: display?.title ?? ref.name,
            favorite: display?.favorite ?? false,
            reference: { kind: 'workspace', path: ref.path, name: ref.name, turnId }
        });
    }
    return entries;
}

export async function listArtifacts(scope?: { projectId?: string; all: boolean }) {
    // 智能体按来源项目预筛，避免每次查询都载入其他项目会话。读取前仍复核最新的来源归属。
    const conversations = (await getConversationStore().list()).filter(
        (c) => !scope || (!c.origin && (scope.all || c.projectId === scope.projectId))
    );
    const entries: ArtifactEntry[] = [];
    for (let i = 0; i < conversations.length; i += 8) {
        const batch = await Promise.allSettled(conversations.slice(i, i + 8).map(({ id }) => entriesFor(id)));
        // 单个会话快照损坏时保留其他成果，不回写源文件，也不记录可能包含正文的解析错误。
        for (const [offset, result] of batch.entries()) {
            if (result.status === 'fulfilled') entries.push(...result.value);
            else log.warn('跳过不可读取的成果索引', { conversationId: conversations[i + offset].id });
        }
    }
    return entries.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

export async function patchArtifact(key: string, patch: ArtifactPatch) {
    const [id, digest, extra] = key.split('.');
    const missing = new WorkspaceError(404, '成果不存在或已移除');
    if (!isValidConversationId(id) || !/^[a-f0-9]{64}$/.test(digest) || extra !== undefined) throw missing;
    const conversation = await getConversationStore().get(id);
    if (!conversation || conversation.id !== id) throw missing;
    if (patch.linkedProjectId && !(await getProjectStore().list()).some((p) => p.id === patch.linkedProjectId))
        throw new WorkspaceError(404, '关联项目不存在');
    await mutateWorkspace(id, (state) => {
        for (const item of registered(id, state.turns)) {
            if (item.key !== key) continue;
            if (!conversation.messages.some((m) => m.role === 'user' && m.id === item.turnId)) throw missing;
            const display = item.turn.presentation;
            display[key] = { ...display[key], ...patch };
            return;
        }
        throw missing;
    });
}

/** 文件迁移时保留原交付证据。新路径独立登记，不能继承原路径的历史、票据或授权。 */
export async function relocateArtifact(id: string, newPath: string) {
    const entry = (await listArtifacts()).find((e) => e.id === id);
    if (!entry) throw new WorkspaceError(404, '原成果已移除');
    const { conversationId, turnId, reference } = entry;
    try {
        await inspectFile(conversationId, reference);
        throw new WorkspaceError(409, '原文件仍可访问，无需重新定位');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const info = await inspectFile(conversationId, { ...reference, path: newPath });
    if (!info.stat.size || info.real === reference.path) throw new WorkspaceError(409, '请选择新的非空文件');
    const name = path.basename(info.real);
    if (name.length > 200 || info.real.length > 4096) throw new WorkspaceError(400, '文件名或路径过长');
    const key = artifactId(conversationId, turnId, info.real);
    let registered = false;
    await updateWorkspace(conversationId, turnId, (turn) => {
        if (!turn.summary.artifacts.some((r) => r.kind === 'workspace' && r.path === reference.path))
            throw new WorkspaceError(404, '原成果已移除');
        if (!turn.summary.artifacts.some((r) => r.kind === 'workspace' && r.path === info.real)) {
            turn.summary.artifacts.push({ kind: 'workspace', path: info.real, name, turnId });
            turn.registeredAt[key] = Date.now();
        }
        turn.replacements[id] = key;
        registered = true;
    });
    if (!registered) throw new WorkspaceError(404, '来源轮次已移除');
    return { id: key };
}
