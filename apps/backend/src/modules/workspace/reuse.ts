import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { ArtifactTemplate, ArtifactTemplateInput } from '@zhuixun/shared';
import { z } from 'zod';

import { KeyedSerialQueue, writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { getProjectStore } from '@/modules/projects';

import { artifactId } from './artifact-id';
import { listArtifacts } from './artifacts';
import { inspectFile, WorkspaceError } from './files';
import { updateWorkspace } from './store';

const queue = new KeyedSerialQueue();
const file = () => path.join(paths.sessionsDir(), '.artifact-templates');
const template = z.strictObject({
    id: z.uuid(),
    name: z.string().trim().min(1).max(80),
    instruction: z.string().trim().min(1).max(2000),
    artifactIds: z
        .array(z.string().regex(/^[\w-]{1,128}\.[a-f0-9]{64}$/))
        .min(1)
        .max(10),
    projectId: z
        .string()
        .regex(/^[\w-]{1,128}$/)
        .optional()
});
export const templateInput = template.omit({ id: true });

export async function listTemplates(): Promise<ArtifactTemplate[]> {
    try {
        return z
            .array(template)
            .max(100)
            .parse(JSON.parse(await fs.readFile(file(), 'utf8')));
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw new WorkspaceError(500, '模板列表无法读取，已保留原文件');
    }
}

export function saveTemplate(input: ArtifactTemplateInput | string) {
    const target = file();
    return queue.run(target, async () => {
        let items = await listTemplates();
        if (typeof input === 'string') {
            items = items.filter((item) => item.id !== input);
        } else {
            if (items.length >= 100) throw new WorkspaceError(409, '模板已满，请先删除不再使用的模板');
            const ids = new Set((await listArtifacts()).map((entry) => entry.id));
            if (!input.artifactIds.every((id) => ids.has(id))) throw new WorkspaceError(404, '成果已移除');
            if (input.projectId && !(await getProjectStore().list()).some((p) => p.id === input.projectId))
                throw new WorkspaceError(404, '项目不存在');
            items.unshift({ ...input, artifactIds: [...new Set(input.artifactIds)], id: randomUUID() });
        }
        await writeFileAtomic(target, JSON.stringify(items), { mode: 0o600 });
        return items;
    });
}

/** 文件迁移时保留原交付证据。新路径独立登记，不能继承原路径的历史、票据或授权。 */
export async function relocateArtifact(id: string, newPath: string) {
    const entry = (await listArtifacts()).find((e) => e.id === id);
    if (!entry) throw new WorkspaceError(404, '原成果已移除');
    const { conversationId, turnId, reference } = entry;
    try {
        await inspectFile(conversationId, reference);
        throw new WorkspaceError(409, '原文件仍可访问，无需重新定位');
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const info = await inspectFile(conversationId, { ...reference, path: newPath });
    if (!info.stat.size || info.real === reference.path) throw new WorkspaceError(409, '请选择新的非空文件');
    const name = path.basename(info.real);
    if (name.length > 200 || info.real.length > 4096) throw new WorkspaceError(400, '文件名或路径过长');
    const key = artifactId(conversationId, turnId, info.real);
    let registered = false;
    await updateWorkspace(conversationId, turnId, (turn) => {
        if (!turn.summary.artifacts.some((r) => r.kind === 'workspace' && r.path === reference.path))
            throw new WorkspaceError(404, '原成果已移除');
        if (!turn.summary.artifacts.some((r) => r.kind === 'workspace' && r.path === info.real)) {
            turn.summary.artifacts.push({ kind: 'workspace', path: info.real, name, turnId });
            turn.registeredAt[key] = Date.now();
        }
        turn.replacements[id] = key;
        registered = true;
    });
    if (!registered) throw new WorkspaceError(404, '来源轮次已移除');
    return { id: key };
}
