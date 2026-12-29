/** workspace 公开面：会话摘要与文件引用独立于聊天镜像保存，文件引用从不作为授权。 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Task, WorkspaceFileReference } from '@zhuixun/shared';
import { tool, type TextStreamPart, type ToolSet } from 'ai';
import { z } from 'zod';

import { filePathOf } from '@/agent/tools/shell/file-path';
import { paths } from '@/config/paths';

import { artifactId } from './artifact-id';
import { inspectFile, WorkspaceError } from './files';
import { readWorkspace, updateWorkspace } from './store';
import { captureArtifact } from './versions';

export { artifactVersions } from './versions';

export { listArtifacts, patchArtifact, relocateArtifact } from './artifacts';
export {
    desktopFileLocation,
    approveFile,
    revokeWorkspaceAccess,
    inspectFile,
    readFileContent,
    resolveFile,
    createFileDownload,
    consumeFileDownload,
    WorkspaceError
} from './files';
export {
    beginWorkspace,
    discardWorkspaceTurns,
    pruneWorkspace,
    readWorkspace,
    subscribeWorkspace,
    updateWorkspace
} from './store';

const identityLoads = new Map<string, Promise<{ workspaceInstanceId: string }>>();

/** 稳定数据集 UUID；同进程并发初始化共用一个任务，避免读到尚未写完的身份。 */
export function workspaceIdentity() {
    const file = paths.workspaceIdentityFile();
    let pending = identityLoads.get(file);
    if (!pending) {
        pending = loadIdentity(file);
        identityLoads.set(file, pending);
        void pending.catch(() => identityLoads.delete(file));
    }
    return pending;
}
async function loadIdentity(file: string) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
        await fs.writeFile(file, randomUUID(), { flag: 'wx', mode: 0o600 });
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const id = (await fs.readFile(file, 'utf8')).trim();
    if (!z.uuid().safeParse(id).success) throw new Error('工作区身份文件损坏');
    return { workspaceInstanceId: id };
}

/** 两种主 agent 共用显式交付登记；版本库仅在无需审批时自动存档。 */
export function createWorkspaceTools(sessionId?: string, turnId?: string): ToolSet {
    if (!sessionId || !turnId) return {};
    return {
        register_artifact: tool({
            description:
                '将本轮生成的交付文件（报告、图片、PDF 等）登记到会话产物列表。普通源码修改与临时脚本不要登记。先完成文件写入，再传非空文件路径；登记不授予读取权限。',
            inputSchema: z.object({ path: z.string().min(1).max(4096), name: z.string().min(1).max(200).optional() }),
            execute: async ({ path: file, name }) => {
                const reference: WorkspaceFileReference = {
                    kind: 'workspace',
                    path: file,
                    name: name ?? path.basename(file),
                    turnId
                };
                try {
                    const info = await inspectFile(sessionId, reference);
                    // 仅创建占位文件时不能声称交付成功。登记先校验属性，再由版本模块独立检查读取权限。
                    if (info.stat.size === 0) return { ok: false, error: '交付文件为空，请写入内容后重新登记。' };
                    const normalized = { ...reference, path: info.real };
                    await updateWorkspace(sessionId, turnId, (turn) => {
                        if (!turn.summary.artifacts.some((a) => a.kind === 'workspace' && a.path === normalized.path))
                            turn.summary.artifacts.push(normalized);
                        turn.registeredAt[artifactId(sessionId, turnId, normalized.path)] = Date.now();
                    });
                    await captureArtifact(sessionId, turnId, normalized.path, 'register');
                    return { ok: true, artifact: normalized };
                } catch (error) {
                    if (error instanceof WorkspaceError) return { ok: false, error: error.message };
                    throw error;
                }
            }
        })
    };
}

// 浏览器可能将结构化输出写入 stderr。只收显式来源行，不把快照里的任意链接当作访问记录。
export function commandSources(output: Record<string, unknown> | undefined) {
    const sources = new Map<string, string>();
    if (output?.exitCode !== 0) return sources;
    for (const stream of [output.stdout, output.stderr]) {
        if (typeof stream !== 'string') continue;
        for (const line of stream.split('\n')) {
            if (!line.startsWith('ZHUIXUN_SOURCE ') || line.length > 2400) continue;
            try {
                const { url, title } = JSON.parse(line.slice('ZHUIXUN_SOURCE '.length));
                if (typeof url !== 'string' || typeof title !== 'string' || !title.trim()) continue;
                const link = new URL(url);
                if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password) continue;
                sources.set(link.href, title.trim().slice(0, 180));
                if (sources.size >= 10) return sources;
            } catch {
                continue;
            }
        }
    }
    return sources;
}

/** 只观察结构化成功输出，不猜测 Bash stdout；异步调用者需顺序 await。 */
export async function observeWorkspacePart(id: string, turnId: string, part: TextStreamPart<ToolSet>) {
    if (part.type === 'source' && part.sourceType === 'url' && /^https?:\/\//i.test(part.url)) {
        await updateWorkspace(id, turnId, (turn) => {
            if (!turn.summary.sources.some((s) => s.url === part.url))
                turn.summary.sources.push({ id: part.id, name: part.title ?? part.url, url: part.url });
        });
    }
    if (part.type !== 'tool-result') return;
    const output = part.output as Record<string, unknown> | undefined;
    // 批量 wait 的顶层失败不代表每项都失败；失败运行也可能已成功取回部分网页。
    if (part.toolName === 'wait_agent') {
        const links = new Map<string, string>();
        for (const row of Array.isArray(output?.results) ? output.results : [output]) {
            if (!Array.isArray(row?.sources)) continue;
            for (const source of row.sources) {
                if (typeof source?.url !== 'string' || !URL.canParse(source.url)) continue;
                const link = new URL(source.url);
                if (!['http:', 'https:'].includes(link.protocol) || link.username || link.password) continue;
                links.set(
                    link.href,
                    typeof source.title === 'string' && source.title ? source.title.slice(0, 180) : link.href
                );
            }
        }
        if (links.size)
            await updateWorkspace(id, turnId, (turn) => {
                for (const [url, name] of links)
                    if (!turn.summary.sources.some((s) => s.url === url))
                        turn.summary.sources.push({ id: url, url, name });
            });
        return;
    }
    if (output?.ok === false) return;
    const input = part.input as Record<string, unknown> | undefined;
    const task = ['TaskCreate', 'TaskUpdate', 'TaskList'].includes(part.toolName);
    const file =
        ['Read', 'Write', 'Edit', 'apply_proposal'].includes(part.toolName) &&
        typeof (input?.path ?? input?.file_path) === 'string'
            ? String(input?.path ?? input?.file_path)
            : undefined;
    const url =
        part.toolName === 'WebFetch' && typeof input?.url === 'string'
            ? typeof output?.finalUrl === 'string'
                ? output.finalUrl
                : input.url
            : undefined;
    const sources = part.toolName === 'Bash' ? commandSources(output) : undefined;
    if (!task && !file && !url && !sources?.size) return;
    await updateWorkspace(id, turnId, (turn) => {
        for (const [href, title] of sources ?? []) {
            if (!turn.summary.sources.some((s) => s.url === href))
                turn.summary.sources.push({ id: href, name: title, url: href });
        }
        if (task && Array.isArray(output?.tasks)) turn.summary.tasks = output.tasks as Task[];
        if (file) {
            const absolute = filePathOf(turn.cwd, file);
            if (!turn.files.includes(absolute)) turn.files.push(absolute);
            if (part.toolName === 'Read') {
                if (!turn.summary.sources.some((s) => s.id === absolute))
                    turn.summary.sources.push({
                        id: absolute,
                        name: path.basename(absolute),
                        file: { kind: 'workspace', path: absolute, name: path.basename(absolute), turnId }
                    });
            } else if (!turn.summary.changedPaths.includes(absolute)) turn.summary.changedPaths.push(absolute);
        }
        if (url && /^https?:\/\//i.test(url) && !turn.summary.sources.some((s) => s.url === url))
            turn.summary.sources.push({ id: url, name: url, url });
    });
}

/** 异步消息流只更新摘要。快照在 Write/Edit 执行完、释放写锁之前记录，避免重放旧结果时误记当前文件。 */
export function artifactWriteRecorder(sessionId?: string, turnId?: string) {
    if (!sessionId || !turnId) return;
    return (absolutePath: string) => captureArtifact(sessionId, turnId, absolutePath, 'agent');
}

/** 服务端快照对账：过滤已经被回滚/重新生成移除的轮次。 */
export async function workspaceSummaries(id: string, validTurns: Set<string>) {
    return (await readWorkspace(id)).turns.filter((t) => validTurns.has(t.summary.turnId)).map((t) => t.summary);
}

export { retrievalTools } from './retrieval';
