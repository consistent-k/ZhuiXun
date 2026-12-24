import fs from 'node:fs/promises';
import path from 'node:path';

import type { ArtifactPatch, ArtifactVersion, WorkspaceSummary } from '@zhuixun/shared';
import { z } from 'zod';

import { KeyedSerialQueue, writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { isValidConversationId } from '@/modules/conversations';
import { createLogger } from '@/platform/logging/index';

import { artifactId } from './artifact-id';

const log = createLogger('WorkspaceVersions');

export interface SavedVersion extends ArtifactVersion {
    path: string;
    digest: string;
    turnId: string;
}

// 成果版本损坏时拒绝读改写，避免索引已提交后清理非法路径又抛错，误删新写的正文。
const versionIndex = z
    .array(
        z.object({
            id: z.uuid(),
            path: z.string().min(1),
            turnId: z.string().min(1),
            source: z.enum(['register', 'agent', 'external', 'baseline', 'restore', 'edit']),
            size: z.int().nonnegative(),
            createdAt: z.int().nonnegative(),
            digest: z.string().regex(/^[a-f0-9]{64}$/)
        })
    )
    .max(1000)
    .refine((items) => new Set(items.map((v) => v.id)).size === items.length);
export interface WorkspaceTurn {
    replacements: Record<string, string>;
    taskId?: string;
    registeredAt: Record<string, number>;
    presentation: Record<string, ArtifactPatch>;
    summary: WorkspaceSummary;
    cwd: string;
    roots: string[];
    /** 共享临时根不授予整根读取；只允许本轮工具确认触碰过的文件。 */
    temporary: boolean;
    files: string[];
}
interface WorkspaceState {
    versions: SavedVersion[];
    version: 2;
    turns: WorkspaceTurn[];
}
const writes = new KeyedSerialQueue();
const listeners = new Map<string, Set<(summary: WorkspaceSummary) => void>>();

function statePath(id: string): string {
    if (!isValidConversationId(id)) throw new Error('非法会话 id');
    return path.join(paths.sessionsDir(), id, 'workspace.json');
}

export function versionPath(id: string, version: string) {
    if (!/^[a-f0-9-]{36}$/.test(version)) throw new Error('非法成果版本');
    return path.join(path.dirname(statePath(id)), 'artifact-' + version + '.bin');
}

/** 只读会话附属快照；不把读取错误当作空数据覆盖。 */
export async function readWorkspace(id: string): Promise<WorkspaceState> {
    try {
        const state = JSON.parse(await fs.readFile(statePath(id), 'utf8')) as WorkspaceState;
        if (state.version !== 2 || !Array.isArray(state.turns)) throw new Error('工作区快照格式不正确');
        if (!versionIndex.safeParse(state.versions).success) throw new Error('成果版本索引损坏，已保留原文件');
        // 成果必须有自己的登记时间和轮次。会话更新时间会因改名等无关操作改变，不能用于成果排序。
        for (const turn of state.turns) {
            const { summary, registeredAt, presentation, replacements } = turn;
            if (
                ![registeredAt, presentation, replacements].every(
                    (value) => value && typeof value === 'object' && !Array.isArray(value)
                )
            )
                throw new Error('成果索引格式不正确');
            for (const ref of summary.artifacts) {
                if (ref.kind !== 'workspace') continue;
                if (
                    ref.turnId !== summary.turnId ||
                    !Number.isSafeInteger(registeredAt[artifactId(id, summary.turnId, ref.path)])
                )
                    throw new Error('成果登记信息不完整');
            }
        }
        return state;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 2, turns: [], versions: [] };
        throw error;
    }
}

/** 每会话串行读改写，rename 成功后才发布，防止旧快照覆盖新工具结果。 */
export function mutateWorkspace(
    id: string,
    mutate: (state: WorkspaceState) => void | false | Promise<void | false>
): Promise<void> {
    return writes.run(id, async () => {
        const state = await readWorkspace(id);
        // 已删除或回滚的轮次可能还有迟到更新，不能重新创建空的会话目录。
        const previous = state.versions;
        if ((await mutate(state)) === false) return;
        // 保留紧凑 JSON 与私有权限；原子替换和失败清理由同一实现保证。
        await writeFileAtomic(statePath(id), JSON.stringify(state), { mode: 0o600 });
        // 索引提交成功后才回收失去引用的快照，避免写入失败导致历史正文丢失。
        if (previous !== state.versions) {
            const retained = new Set(state.versions.map((v) => v.id));
            for (const v of previous)
                if (!retained.has(v.id)) {
                    await fs.rm(versionPath(id, v.id), { force: true }).catch(() => log.warn('未能清理过期成果快照'));
                }
        }
    });
}

/** 建立轮次上下文；审批续跑不重置已有摘要。 */
export async function beginWorkspace(
    id: string,
    turnId: string,
    cwd: string,
    roots: string[],
    temporary: boolean,
    taskId?: string
) {
    await mutateWorkspace(id, (state) => {
        const existing = state.turns.find((t) => t.summary.turnId === turnId);
        if (existing) {
            existing.summary.status = 'running';
            existing.summary.revision++;
            return;
        }
        state.turns.push({
            registeredAt: {},
            presentation: {},
            replacements: {},
            taskId,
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
        if (state.versions.length) {
            const valid = new Set(state.turns.map((t) => t.summary.turnId));
            const paths = new Set(
                state.turns.flatMap((t) => t.summary.artifacts.filter((a) => a.kind === 'workspace').map((a) => a.path))
            );
            state.versions = state.versions.filter((v) => valid.has(v.turnId) && paths.has(v.path));
        }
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
