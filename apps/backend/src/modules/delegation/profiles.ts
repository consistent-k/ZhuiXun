import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { AgentProfile } from '@zhuixun/shared';
import { z } from 'zod';

import { SerialQueue, writeJsonAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { resolveModelRef, listProviders } from '@/config/settings-store';
import { quarantineCorrupt } from '@/platform/fs/quarantine';

export function resolveAgentModel(ref: string) {
    if (!listProviders().some((p) => p.configured && p.models.some((m) => p.name + '/' + m === ref))) return null;
    return resolveModelRef(ref);
}
const defaults = [
    ['general', '通用助手', '综合分析多个问题，说明依据与待确认事项。'],
    ['explorer', '调研助手', '定位文件、事实和证据，指出信息缺口。'],
    ['planner', '规划助手', '拆解目标、依赖顺序和验收条件。'],
    ['reviewer', '审查助手', '独立复核结论，指出风险和未验证项。'],
    ['writer', '写作助手', '根据已核实材料起草正文，标记不确定信息。'],
    ['worker', '执行助手', '针对已读取的文件提出精确修改，由主会话审批和应用。']
].map(([id, name, instructions]): AgentProfile => ({
    id,
    name,
    instructions,
    access: 'read',
    enabled: true,
    builtin: true,
    automation: false,
    maxSteps: 25,
    maxTokens: 100000
}));
export const profileInput = z.object({
    name: z.string().trim().min(1).max(48),
    instructions: z.string().trim().min(1).max(5000),
    model: z.string().trim().min(1).max(512).optional(),
    access: z.enum(['text', 'read']),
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
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(defaults);
        throw e;
    }
    const saved = profileInput
        .extend({ id: z.string().regex(/^[a-z0-9-]+$/) })
        .array()
        .parse(JSON.parse(raw));
    const all = new Map(defaults.map((p) => [p.id, p]));
    for (const entry of saved) all.set(entry.id, { ...entry, builtin: defaults.some((d) => d.id === entry.id) });
    return [...all.values()];
}
export class ProfileError extends Error {}
// 只从当前版本的内置定义恢复。复用保存队列和重名校验，不信任客户端传入的 builtin 标志。
export async function restoreBuiltinProfile(id: string) {
    const original = defaults.find((agent) => agent.id === id);
    if (!original) throw new ProfileError('只能恢复内置智能体的默认配置');
    return changeProfile(id, profileInput.parse(original));
}

export async function changeProfile(id: string | undefined, input?: z.infer<typeof profileInput>) {
    return queue.run(async () => {
        const all = await profiles();
        const existing = all.find((p) => p.id === id);
        if (id && !existing) throw new ProfileError('智能体不存在');
        if (!input) {
            if (!existing || existing.builtin) throw new ProfileError('不能删除内置智能体');
            all.splice(all.indexOf(existing), 1);
        } else {
            if (all.some((p) => p.name === input.name && p.id !== id)) throw new ProfileError('名称已存在');
            if (id === 'worker' && input.access !== 'read') throw new ProfileError('执行助手需要只读权限');
            if (input.automation && id === 'worker') throw new ProfileError('执行助手不能用于定时任务');
            if (input.model && input.enabled && !resolveAgentModel(input.model)?.apiKey)
                throw new ProfileError('所选模型不可用');
            if (input.costLimit && !input.currency) throw new ProfileError('请指定预算币种');
            const next = { ...input, id: id ?? randomUUID(), builtin: !!existing?.builtin };
            if (existing) all[all.indexOf(existing)] = next;
            else if (all.length < 36) all.push(next);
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
