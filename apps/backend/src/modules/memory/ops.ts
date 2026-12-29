import { z } from 'zod';

import { createLogger } from '@/platform/logging/index';

import { resolveMemoryRoot } from './scope';
import { getMemoryStore } from './store';
import type { MemoryScope, MemoryType } from './types';

const log = createLogger('Memory');

export interface MemoryWriteOp {
    action: 'write';
    scope: MemoryScope;
    name: string;
    type: MemoryType;
    description: string;
    content: string;
}
export interface MemoryDeleteOp {
    action: 'delete';
    scope: MemoryScope;
    name: string;
}
export type MemoryOp = MemoryWriteOp | MemoryDeleteOp;

const target = z.object({ name: z.string().trim().min(1), scope: z.enum(['global', 'project']).optional() });
const operation = z.discriminatedUnion('action', [
    target.extend({ action: z.literal('delete') }).strict(),
    target
        .extend({
            action: z.literal('write'),
            type: z.enum(['user', 'feedback', 'project', 'reference']),
            description: z.string().optional(),
            content: z.string().refine((v) => !!v.trim())
        })
        .strict()
]);

// 抽取必须显式指定层。整理的层由调用方锁定，不能把项目操作降级到全局。
export function parseMemoryOps(arr: unknown, hasProject: boolean, layer?: MemoryScope): MemoryOp[] {
    if (!Array.isArray(arr)) return [];
    const ops: MemoryOp[] = [];
    for (const raw of arr) {
        const parsed = operation.safeParse(raw);
        if (!parsed.success) continue;
        const op = parsed.data;
        const scope = layer ?? op.scope;
        if (!scope || (scope === 'project' && !hasProject)) continue;
        if (op.action === 'delete') ops.push({ ...op, scope });
        else ops.push({ ...op, scope, description: op.description ?? '' });
        if (ops.length === 64) break;
    }
    return ops;
}

export interface ApplyResult {
    written: number;
    deleted: number;
}

/** 应用一批记忆操作（写/删）到对应层 store；单条失败不影响其余。 */
export async function applyMemoryOps(
    ops: readonly MemoryOp[],
    ctx: { projectId?: string; sessionId?: string; revisions?: Partial<Record<MemoryScope, number>> }
): Promise<ApplyResult> {
    let written = 0;
    let deleted = 0;
    for (const op of ops) {
        const since = ctx.revisions?.[op.scope];
        if (ctx.revisions && since === undefined) continue;
        const store = getMemoryStore(resolveMemoryRoot(op.scope, ctx.projectId));
        try {
            if (op.action === 'write') {
                if (!op.content.trim()) continue;
                await store.write(
                    {
                        name: op.name,
                        type: op.type,
                        // 省略描述时沿用原索引，避免更新后失去召回依据。
                        description: op.description.trim() || (await store.read(op.name))?.description || op.name,
                        content: op.content,
                        originSessionId: ctx.sessionId
                    },
                    false,
                    since
                );
                written++;
            } else if (await store.delete(op.name, since)) {
                deleted++;
            }
        } catch (err) {
            log.warn('应用记忆操作失败，跳过', { op, err });
        }
    }
    return { written, deleted };
}
