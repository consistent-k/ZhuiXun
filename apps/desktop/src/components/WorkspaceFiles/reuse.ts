import type { ArtifactEntry, WorkspaceFileReference } from '@zhuixun/shared';

import { quotePrompt, readSourceText, quotedSource, type Citation } from '@/chat/file-citation';
import { SUCCESS_CODE } from '@/constant/code';
import { approveVersionApi, fetchVersionText } from '@/services/artifact-versions';
import {
    approveWorkspaceFileApi,
    fetchArtifactsApi,
    readWorkspaceFileApi,
    resolveWorkspaceFileApi
} from '@/services/workspace';
import { useChatStore, useProjectStore } from '@/stores';
import { useComposerDraftStore } from '@/stores/composerDraftStore';

export function addReferences(
    id: string,
    additions: (Citation & { title: string })[],
    projectId = useProjectStore.getState().currentProjectId
) {
    useComposerDraftStore.getState().update(id, (draft) => {
        const items = new Map(draft.citations?.map((c) => [c.id, c]));
        for (const item of additions) items.set(item.id, item);
        if (items.size > 10) throw new Error('一次最多引用 10 份文件');
        return {
            ...draft,
            projectId: draft.projectId === undefined ? projectId : draft.projectId,
            citations: [...items.values()]
        };
    });
}
export function queueExcerpt(entry: ArtifactEntry, text: string, version: string, range?: Citation['range']) {
    const id = useChatStore.getState().currentConversationId;
    if (!id) throw new Error('请先打开目标对话');
    addReferences(id, [
        { id: entry.id, title: entry.title, version, history: true, range, excerpt: range ? text : undefined }
    ]);
}
export async function findEntry(id: string, reference: WorkspaceFileReference) {
    const result = await fetchArtifactsApi();
    if (result.code !== SUCCESS_CODE) throw new Error(result.message || '无法读取交付文件列表');
    const entry = result.data?.find(
        (e) =>
            e.conversationId === id &&
            e.turnId === reference.turnId &&
            reference.kind === 'workspace' &&
            e.reference.path === reference.path
    );
    if (!entry) throw new Error('只支持引用正式登记的交付文件');
    return entry;
}
export async function queueSelection(
    id: string,
    reference: WorkspaceFileReference,
    text?: string,
    version?: string,
    range?: Citation['range']
) {
    if (text !== undefined && (!text.trim() || text.length > 64000)) throw new Error('请选择 1 至 64000 字');
    const entry = await findEntry(id, reference);
    if (useChatStore.getState().currentConversationId !== id) throw new Error('对话已切换，请重新选择');
    addReferences(id, [{ id: entry.id, title: entry.title, excerpt: text, version, range }]);
}

export async function prepareDraft(
    items: Citation[],
    instruction: string,
    confirm: (name: string) => Promise<boolean>,
    signal: AbortSignal,
    reviewTask?: (prompt: string) => Promise<boolean>
) {
    const response = await fetchArtifactsApi(signal);
    if (!response.data || response.code !== SUCCESS_CODE) throw new Error('无法核对文件列表');
    const parts = [];
    let length = 0;
    for (const item of items) {
        const entry = response.data.find((e) => e.id === item.id);
        if (!entry) throw new Error('引用文件已移除，请重新选择');
        const part = await prepareCitation(entry, item, confirm, signal);
        length += part.source.content.length;
        if (length > 64000) throw new Error('引用超过 64000 字，请减少文件或改用选区');
        parts.push(part);
    }
    const prompt = quotePrompt(
        instruction,
        parts.map((p) => p.source),
        !!reviewTask
    );
    if (reviewTask) {
        if (prompt.length > 12000) throw new Error('任务含引用最多 12000 字，请减少引用');
        if (!(await reviewTask(prompt))) return;
    }
    // 核对窗口可能长时间打开。确认后再复查内容，避免把已变化的版本交给任务。
    for (const part of parts) await part.verify();
    signal.throwIfAborted();
    return prompt;
}

/** 每次转交都重新申请来源会话的读取权限，确认时复读以检查版本、授权和轮次。 */
export async function prepareCitation(
    entry: ArtifactEntry,
    item: Citation,
    confirm: (name: string) => Promise<boolean>,
    signal: AbortSignal
) {
    const { conversationId: id, reference } = entry;
    const result = await resolveWorkspaceFileApi(id, reference, signal);
    if (result.code !== SUCCESS_CODE || !result.data) throw new Error(result.message || '无法解析文件');
    const file = result.data;
    if (!item.history && item.version && file.version !== item.version)
        throw new Error('文件已变化，请重新选择要引用的内容');
    if (!item.history && (file.tooLarge || !['text', 'markdown'].includes(file.preview)))
        throw new Error('仅支持预览范围内的文本交付文件，请选用文本版本');
    if (file.approvalRequired) {
        if (!(await confirm(file.name + (item.history ? '（含所选历史版本）' : '')))) throw new Error('已取消读取');
        const grant = await (item.history ? approveVersionApi : approveWorkspaceFileApi)(id, file.fileId, signal);
        if (grant.code !== SUCCESS_CODE) throw new Error(grant.message || '授权失败');
    }
    const read = async () => {
        signal.throwIfAborted();
        const text =
            item.history && item.version
                ? await fetchVersionText(entry, item.version, file.fileId)
                : await readSourceText(await readWorkspaceFileApi(id, file.fileId, signal));
        signal.throwIfAborted();
        return quotedSource(entry, item, text, item.version ?? file.version);
    };
    const source = await read();
    return {
        source,
        verify: async () => {
            if (JSON.stringify(await read()) !== JSON.stringify(source)) throw new Error('引用内容已变化，请重新核对');
        }
    };
}
