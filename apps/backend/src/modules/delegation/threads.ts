import { ThreadPool, canContinue } from '@/agent/tools/delegation/threads';

const sessions = new Map<string, ThreadPool>();

// 历史仅供同一会话续聊，不缓存模型、密钥、工具实例或已批准的权限。
export function sessionThreads(sessionId?: string) {
    if (!sessionId) return new ThreadPool();
    const pool = sessions.get(sessionId) ?? new ThreadPool();
    sessions.delete(sessionId);
    sessions.set(sessionId, pool);
    for (const [id, entry] of sessions) {
        if (sessions.size <= 32) break;
        if (id !== sessionId && ![...entry.threads.values()].some((t) => !t.terminal)) clearThreads(id);
    }
    return pool;
}

// 以运行 ID 校验，旧抽屉不能把消息投递给同一智能体的下一次运行。
export function messageRun(runId: string, content: string, recipient: 'parent' | 'child' = 'child') {
    for (const pool of sessions.values()) {
        for (const thread of pool.threads.values()) {
            if (thread.row?.id === runId)
                return recipient === 'parent' ? pool.steer(thread, content) : pool.send(thread.agentId, content).ok;
        }
    }
    return false;
}
export function threadStatus(row: { sessionId?: string; agentId?: string; id: string }) {
    const t = row.sessionId && row.agentId ? sessions.get(row.sessionId)?.threads.get(row.agentId) : undefined;
    if (!t || t.row?.id !== row.id) return {};
    return { canResume: canContinue(t), parentWaiting: sessions.get(row.sessionId!)?.waiting(t) };
}

export function clearThreads(sessionId?: string) {
    for (const [id, pool] of sessions) {
        if (sessionId === undefined || id === sessionId) {
            pool.dispose();
            sessions.delete(id);
        }
    }
}
