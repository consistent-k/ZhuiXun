import type { ArtifactEntry, WorkspaceFileReference } from '@zhuixun/shared';
import { create } from 'zustand';

import { SUCCESS_CODE } from '@/constant/code';
import { approveVersionApi, fetchVersionText } from '@/services/artifact-versions';
import {
    approveWorkspaceFileApi,
    fetchArtifactsApi,
    readWorkspaceFileApi,
    resolveWorkspaceFileApi
} from '@/services/workspace';

import { readSourceText, quotedSource, type Citation } from './quote';

/** 只驻留内存，不缓存授权、文件票据或历史正文。 */
export const useCitations = create<{ items: Citation[]; replace: (items: Citation[]) => void }>((set) => ({
    items: [],
    replace: (items) => set({ items })
}));

function add(item: Citation) {
    const { items, replace } = useCitations.getState();
    const others = items.filter((i) => i.id !== item.id);
    if (others.length >= 10) throw new Error('一次最多引用 10 份成果');
    replace([...others, item]);
}

export function queueExcerpt(entry: ArtifactEntry, text: string, version: string, range?: Citation['range']) {
    add({ id: entry.id, version, history: true, range, excerpt: range ? text : undefined });
}

export async function queueSelection(
    id: string,
    reference: WorkspaceFileReference,
    text: string,
    version: string,
    range?: Citation['range']
) {
    if (!text.trim() || text.length > 64000) throw new Error('请选择 1 至 64000 字');
    const result = await fetchArtifactsApi();
    if (result.code !== SUCCESS_CODE) throw new Error(result.message || '无法读取成果列表');
    const entry = result.data?.find(
        (e) =>
            e.conversationId === id &&
            e.turnId === reference.turnId &&
            reference.kind === 'workspace' &&
            e.reference.path === reference.path
    );
    if (!entry) throw new Error('只支持引用正式登记的成果');
    add({ id: entry.id, excerpt: text, version, range });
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
        throw new Error('仅支持预览范围内的文本成果，请选用文本版本');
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
