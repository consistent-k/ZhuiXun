import { getResumableStreamStore } from '@/modules/chat';
import { ConversationConflictError } from '@/modules/conversations';
import { getLogger } from '@/platform/logging/index';

// 必须在持锁期间、改写历史或恢复文件前完成。批量清理要等所有回放关闭，避免提前释放锁。
export async function clearConversationReplays(ids: readonly string[]): Promise<void> {
    const streams = getResumableStreamStore();
    const results = await Promise.allSettled(ids.map((id) => streams.forget(id)));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) {
        getLogger('Chat').warn('清理会话回放失败', { err: failure.reason });
        throw new ConversationConflictError('无法清理会话回放，请检查文件占用或存储权限后重试');
    }
}
