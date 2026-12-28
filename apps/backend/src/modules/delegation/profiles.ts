import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { AgentProfile } from '@zhuixun/shared';
import { z } from 'zod';

import { SerialQueue, writeJsonAtomic } from '@/config/atomic-json';
import { hasModelAuth } from '@/config/model-auth';
import { paths } from '@/config/paths';
import { resolveModelRef, listProviders } from '@/config/settings-store';
import { quarantineCorrupt } from '@/platform/fs/quarantine';

export function resolveAgentModel(ref: string) {
    if (!listProviders().some((p) => p.models.some((m) => p.name + '/' + m === ref))) return null;
    const config = resolveModelRef(ref);
    return config && hasModelAuth(config) ? config : null;
}
export const profileInput = z.object({
    name: z.string().trim().min(1).max(48),
    instructions: z.string().trim().min(1).max(5000),
    model: z.string().trim().min(1).max(512).optional(),
    access: z.enum(['text', 'read', 'research', 'execute']),
    allowedTools: z.array(z.string().trim().min(1).max(80)).max(32).optional(),
    enabled: z.boolean(),
    automation: z.boolean(),
    maxSteps: z.number().int().min(1).max(25),
    maxTokens: z.number().int().min(1).max(100000),
    costLimit: z.number().positive().max(10000).optional(),
    currency: z.enum(['CNY', 'USD']).optional()
});
const file = () => path.join(paths.sessionsDir(), '.delegation', 'profiles.json');
const queue = new SerialQueue();
export async function profiles(): Promise<AgentProfile[]> {
    let raw: string;
    try {
        raw = await fs.readFile(file(), 'utf8');
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw e;
    }
    const saved = profileInput
        .extend({ id: z.string().regex(/^[a-z0-9-]+$/) })
        .array()
        .parse(JSON.parse(raw));
    // 用户创建的模板均由服务端分配 UUID，落盘中的系统预设不能成为用户模板。
    return saved.filter((entry) => z.string().uuid().safeParse(entry.id).success);
}
export class ProfileError extends Error {}

export async function changeProfile(id: string | undefined, input?: z.infer<typeof profileInput>) {
    return queue.run(async () => {
        const all = await profiles();
        const existing = all.find((p) => p.id === id);
        if (id && !existing) throw new ProfileError('智能体不存在');
        if (!input) {
            if (!existing) throw new ProfileError('智能体不存在');
            all.splice(all.indexOf(existing), 1);
        } else {
            if (all.some((p) => p.name === input.name && p.id !== id)) throw new ProfileError('名称已存在');
            if (input.access === 'execute' && !input.allowedTools?.length)
                throw new ProfileError('请选择允许的执行工具');
            if (input.model && input.enabled && !resolveAgentModel(input.model))
                throw new ProfileError('所选模型不可用');
            if (input.costLimit && !input.currency) throw new ProfileError('请指定预算币种');
            const next = { ...input, id: id ?? randomUUID() };
            if (existing) all[all.indexOf(existing)] = next;
            else if (all.length < 30) all.push(next);
            else throw new ProfileError('最多创建 30 个自定义智能体');
        }
        await writeJsonAtomic(file(), all, { mode: 0o600 });
        return all;
    });
}

// 仅显式恢复损坏文件，正常数据与权限错误都不能触发重置。
export function resetCorruptProfiles() {
    return queue.run(async () => {
        try {
            await profiles();
            return false;
        } catch (err) {
            if (!(err instanceof SyntaxError || err instanceof z.ZodError)) throw err;
            await quarantineCorrupt(file());
            return true;
        }
    });
}
