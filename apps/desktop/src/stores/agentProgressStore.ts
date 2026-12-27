import type { AgentProgressEvent } from '@zhuixun/shared';
import { create } from 'zustand';

interface ProgressState {
    sessions: Map<string, AgentProgressEvent[]>;
    receive: (sessionId: string, event: AgentProgressEvent) => void;
    clear: (sessionId: string) => void;
}

// 随聊天实例跨路由保留，不持久化。重连按原序回放，续聊用新 runId 替换同一助手。
export const useAgentProgressStore = create<ProgressState>((set) => ({
    sessions: new Map(),
    receive: (sessionId, event) =>
        set((state) => {
            const rows = state.sessions.get(sessionId) ?? [];
            const index = rows.findIndex((row) => row.agentId === event.agentId);
            if (index >= 0 && rows[index].id !== event.id && event.state !== 'queued') return state;
            const next = [...rows];
            if (index === -1) next.push(event);
            else next[index] = event;
            return { sessions: new Map(state.sessions).set(sessionId, next) };
        }),
    clear: (sessionId) =>
        set((state) => {
            if (!state.sessions.has(sessionId)) return state;
            const sessions = new Map(state.sessions);
            sessions.delete(sessionId);
            return { sessions };
        })
}));
