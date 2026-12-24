import type { ArtifactEntry, ArtifactHistory, ArtifactVersionAction } from '@zhuixun/shared';

import { SUCCESS_CODE } from '@/constant/code';
import request from '@/utils/request';

export const approveVersionApi = (id: string, fileId: string, signal?: AbortSignal) =>
    request.post(`/api/conversations/${id}/files/${fileId}/approve`, {
        data: { approved: true, history: true },
        signal,
        hideError: true
    });

async function run<T>(entry: ArtifactEntry, fileId: string, operation: ArtifactVersionAction, signal?: AbortSignal) {
    const response = await request.post<T>(`/api/workspace/artifacts/${encodeURIComponent(entry.id)}/versions`, {
        data: { fileId, operation },
        signal,
        hideError: true
    });
    if (response.code !== SUCCESS_CODE || !response.data) throw new Error(response.message || '版本操作失败');
    return response.data;
}

export const listVersionsApi = (entry: ArtifactEntry, fileId: string, signal: AbortSignal) =>
    run<ArtifactHistory>(entry, fileId, { action: 'list' }, signal);
export const fetchVersionText = async (entry: ArtifactEntry, version: string, fileId: string) =>
    (await run<{ text: string }>(entry, fileId, { action: 'read', version })).text;
export const updateVersionApi = (
    entry: ArtifactEntry,
    fileId: string,
    operation: Exclude<ArtifactVersionAction, { action: 'list' | 'read' }>
) => run<{ ok: true }>(entry, fileId, operation);
