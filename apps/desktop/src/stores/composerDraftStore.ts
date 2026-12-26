import { create } from 'zustand';

import type { Citation } from '@/chat/file-citation';
import type { UploadedAttachment } from '@/services';

export interface PendingAttachment {
    uid: string;
    filename: string;
    mediaType: string;
    size: number;
    status: 'uploading' | 'done' | 'error';
    ref?: UploadedAttachment;
    /** 只在失败时保留已压缩的文件，重试不需要重新选择或压缩。 */
    retryFile?: File;
    errorMessage?: string;
}
export interface ComposerDraft {
    /** 尚未发送的会话没有服务端元信息，返回草稿时据此恢复项目。 */
    projectId?: string | null;
    citations?: (Citation & { title: string })[];
    text: string;
    attachments: PendingAttachment[];
}
export function hasComposerDraft(draft?: ComposerDraft): boolean {
    return !!draft && (!!draft.citations?.length || draft.attachments.length > 0 || draft.text.trim().length > 0);
}

export const EMPTY_DRAFT: ComposerDraft = { text: '', attachments: [] };

/** 草稿按会话隔离，仅驻留内存；上传完成仍写回发起上传的会话，不跟随当前页面。 */
export const useComposerDraftStore = create<{
    drafts: Record<string, ComposerDraft>;
    update: (id: string, change: (draft: ComposerDraft) => ComposerDraft) => void;
    forget: (id: string) => void;
    clear: () => void;
}>((set) => ({
    drafts: {},
    update: (id, change) =>
        set((state) => ({ drafts: { ...state.drafts, [id]: change(state.drafts[id] ?? EMPTY_DRAFT) } })),
    forget: (id) =>
        set((state) => ({ drafts: Object.fromEntries(Object.entries(state.drafts).filter(([key]) => key !== id)) })),
    clear: () => set({ drafts: {} })
}));

// 请求返回时草稿可能已删除，或同一位置已开始重试。仅替换本次请求的占位对象，避免重建空草稿。
export function replaceAttachment(id: string, target: PendingAttachment, next: PendingAttachment): boolean {
    const { drafts, update } = useComposerDraftStore.getState();
    if (!drafts[id]?.attachments.includes(target)) return false;
    update(id, (draft) => ({
        ...draft,
        attachments: draft.attachments.map((item) => (item === target ? next : item))
    }));
    return true;
}
