import { randomBytes } from 'node:crypto';

import { isValidConversationId } from '@/modules/conversations';

const grants = new Map<string, string>();

let forgetPreferences: ((ids?: readonly string[]) => void) | undefined;

// 只有宿主进程能签发授权。HTTP 只能提交凭证，不能通过请求字段自行开启完全访问。
export const desktopApprovalGrants = {
    onForget(callback: (ids?: readonly string[]) => void) {
        forgetPreferences = callback;
    },
    // 刷新只销毁临时凭证，实际删除会话时才一并删除持久化的权限决定。
    forget(ids?: readonly string[]) {
        if (ids) for (const id of ids) grants.delete(id);
        else grants.clear();
        forgetPreferences?.(ids);
    },
    grant(sessionId: string): string {
        if (!isValidConversationId(sessionId)) throw new Error('非法会话 id');
        const token = randomBytes(32).toString('hex');
        grants.set(sessionId, token);
        return token;
    },
    revoke(sessionId: string): void {
        grants.delete(sessionId);
    },
    clear(): void {
        grants.clear();
    }
};

export function hasDesktopApprovalGrant(sessionId?: string, token?: string): boolean {
    return !!sessionId && !!token && grants.get(sessionId) === token;
}
