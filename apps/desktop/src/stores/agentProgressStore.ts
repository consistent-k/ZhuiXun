import type { AgentProgressEvent } from '@zhuixun/shared';
import { create } from 'zustand';

const states = new Set([
    'queued',
    'running',
    'completed',
    'proposed',
    'applying',
    'failed',
    'denied',
    'interrupted',
    'conflict',
    'canceled'
]);
export const isActive = (row: AgentProgressEvent) => ['queued', 'running', 'applying'].includes(row.state);
function valid(data: unknown): data is AgentProgressEvent {
    if (!data || typeof data !== 'object') return false;
    const e = data as Record<string, unknown>;
    // 拒绝异常快照，避免极端序号和时间戳永久遮蔽后续真实帧。
    const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && !!v.trim();
    const integer = (v: unknown, min: number, max: number): v is number =>
        typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
    const latest = Date.now() + 60_000;
    return (
        text(e.id, 128) &&
        text(e.agentId, 128) &&
        text(e.name, 40) &&
        text(e.description, 256) &&
        typeof e.state === 'string' &&
        states.has(e.state) &&
        integer(e.createdAt, 0, latest) &&
        integer(e.steps, 0, 25) &&
        ['error', 'result', 'lastTool'].every(
            (k) => e[k] === undefined || (typeof e[k] === 'string' && e[k].length <= 8192)
        ) &&
        (e.endedAt === undefined || integer(e.endedAt, e.createdAt, latest)) &&
        (e.seq === undefined || integer(e.seq, 1, 2147483647)) &&
        (e.parentWaiting === undefined || typeof e.parentWaiting === 'boolean')
    );
}

// 以本批运行和活动状态区分用户的展开选择，新增运行或全部结束后恢复相应默认值。
export function panelPhase(rows: AgentProgressEvent[], choice?: { key: string; open: boolean }) {
    const active = rows.some(isActive);
    const key = JSON.stringify([active, ...rows.map((r) => r.id)]);
    return { active, key, expanded: choice?.key === key ? choice.open : active };
}

interface ProgressState {
    sessions: Map<string, AgentProgressEvent[]>;
    receive: (sessionId: string, event: unknown) => void;
    clear: (sessionId: string) => void;
}

// 随聊天实例跨路由保留，不持久化。重连按原序回放，续聊用新 runId 替换同一助手。
export const useAgentProgressStore = create<ProgressState>((set) => ({
    sessions: new Map(),
    receive: (sessionId, event) =>
        set((state) => {
            if (!valid(event)) return state;
            const rows = state.sessions.get(sessionId) ?? [];
            const index = rows.findIndex((row) => row.agentId === event.agentId);
            if (index === -1 && rows.length >= 32) return state;
            const old = rows[index];
            // 重放不要求从 queued 开始。按服务端序号排序，终态不能被迟到的运行中帧覆盖。
            if (old) {
                if (event.seq !== undefined && old.seq !== undefined && event.seq <= old.seq) return state;
                if (old.id === event.id) {
                    if (
                        (!isActive(old) &&
                            isActive(event) &&
                            !(old.state === 'proposed' && event.state === 'applying')) ||
                        event.steps < old.steps ||
                        (old.state === 'running' && event.state === 'queued')
                    )
                        return state;
                } else if (
                    event.createdAt < old.createdAt ||
                    (event.createdAt === old.createdAt && event.seq === undefined && event.state !== 'queued')
                )
                    return state;
            }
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
