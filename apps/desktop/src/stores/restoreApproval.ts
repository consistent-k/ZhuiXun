import { desktopApprovalBridge } from '@/utils/request';

import { useChatStore } from './chatStore';

const pending = new Map<string, Promise<void>>();

// 权限菜单和首条请求共用一次恢复，避免重复签发导致先拿到的凭证立即失效。
export function restoreApproval(id: string): Promise<void> {
    const bridge = desktopApprovalBridge();
    if (!bridge || useChatStore.getState().approvalById[id]) return Promise.resolve();
    const existing = pending.get(id);
    if (existing) return existing;
    const task = bridge
        .restore(id)
        .then((selection) => {
            const state = useChatStore.getState();
            if (selection && !state.approvalById[id] && state.currentConversationId === id)
                state.setApproval(id, selection);
        })
        .catch((error) => {
            const state = useChatStore.getState();
            if (!state.approvalById[id] && state.currentConversationId === id) state.setApproval(id, { mode: 'ask' });
            throw error;
        })
        .finally(() => pending.delete(id));
    pending.set(id, task);
    return task;
}
