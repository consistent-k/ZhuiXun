import { create } from 'zustand';

import type { UploadedAttachment } from '@/services';

export interface PendingAttachment {
    uid: string;
    filename: string;
    mediaType: string;
    size: number;
    status: 'uploading' | 'done' | 'error';
    ref?: UploadedAttachment;
}
interface ComposerDraft {
    text: string;
    attachments: PendingAttachment[];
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
