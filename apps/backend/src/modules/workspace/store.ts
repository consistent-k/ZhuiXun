import fs from 'node:fs/promises';
import path from 'node:path';

import type { WorkspaceSummary } from '@zhuixun/shared';

import { KeyedSerialQueue, writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { isValidConversationId } from '@/modules/conversations';

interface WorkspaceTurn {
    summary: WorkspaceSummary;
    cwd: string;
    roots: string[];
    /** 共享临时根不授予整根读取；只允许本轮工具确认触碰过的文件。 */
    temporary: boolean;
    files: string[];
}
interface WorkspaceState {
    version: 1;
    turns: WorkspaceTurn[];
}
const writes = new KeyedSerialQueue();
const listeners = new Map<string, Set<(summary: WorkspaceSummary) => void>>();

function statePath(id: string): string {
    if (!isValidConversationId(id)) throw new Error('非法会话 id');
    return path.join(paths.sessionsDir(), id, 'workspace.json');
}

/** 只读会话附属快照；不把读取错误当作空数据覆盖。 */
export async function readWorkspace(id: string): Promise<WorkspaceState> {
    try {
        const state = JSON.parse(await fs.readFile(statePath(id), 'utf8')) as WorkspaceState;
        if (state.version !== 1 || !Array.isArray(state.turns)) throw new Error('工作区快照格式不正确');
        return state;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, turns: [] };
        throw error;
    }
}

/** 每会话串行读改写，rename 成功后才发布，防止旧快照覆盖新工具结果。 */
function mutateWorkspace(id: string, mutate: (state: WorkspaceState) => void | false): Promise<void> {
    return writes.run(id, async () => {
        const state = await readWorkspace(id);
        // 已删除或回滚的轮次可能还有迟到更新，不能重新创建空的会话目录。
        if (mutate(state) === false) return;
        // 保留紧凑 JSON 与私有权限；原子替换和失败清理由同一实现保证。
        await writeFileAtomic(statePath(id), JSON.stringify(state), { mode: 0o600 });
    });
}

/** 建立轮次上下文；审批续跑不重置已有摘要。 */
export async function beginWorkspace(id: string, turnId: string, cwd: string, roots: string[], temporary: boolean) {
    await mutateWorkspace(id, (state) => {
        const existing = state.turns.find((t) => t.summary.turnId === turnId);
        if (existing) {
            existing.summary.status = 'running';
            existing.summary.revision++;
            return;
        }
        state.turns.push({
            cwd,
            roots,
            temporary,
            files: [],
            summary: {
                conversationId: id,
                turnId,
                revision: 1,
                status: 'running',
                tasks: [],
                sources: [],
                artifacts: [],
                changedPaths: []
            }
        });
    });
}

/** 发布服务端摘要，不允许监听器故障中断会话落盘。 */
export async function updateWorkspace(id: string, turnId: string, update: (turn: WorkspaceTurn) => void) {
    let published: WorkspaceSummary | undefined;
    await mutateWorkspace(id, (state) => {
        const turn = state.turns.find((t) => t.summary.turnId === turnId);
        if (!turn) return false;
        update(turn);
        turn.summary.revision++;
        published = structuredClone(turn.summary);
    });
    if (published)
        for (const listener of listeners.get(id) ?? []) {
            try {
                listener(published);
            } catch {
                /* 已结束流的监听器不能阻断业务落盘。 */
            }
        }
}

/** 本轮摘要监听，解绑后不再向已结束的消息流写入。 */
export function subscribeWorkspace(id: string, listener: (summary: WorkspaceSummary) => void) {
    const set = listeners.get(id) ?? new Set();
    set.add(listener);
    listeners.set(id, set);
    return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(id);
    };
}

function filterWorkspaceTurns(id: string, keep: (turnId: string) => boolean) {
    return mutateWorkspace(id, (state) => {
        const retained = state.turns.filter((turn) => keep(turn.summary.turnId));
        if (retained.length === state.turns.length) return false;
        state.turns = retained;
    });
}

/** 新轮次开始前只保留仍在历史中的摘要。 */
export function pruneWorkspace(id: string, turnIds: string[]) {
    const valid = new Set(turnIds);
    return filterWorkspaceTurns(id, (turnId) => valid.has(turnId));
}

/** 回滚已提交时立即清除撤销的轮次，不等待下次发言，也不删除用户的实际文件。 */
export function discardWorkspaceTurns(id: string, removed: ReadonlySet<string>) {
    return filterWorkspaceTurns(id, (turnId) => !removed.has(turnId));
}
