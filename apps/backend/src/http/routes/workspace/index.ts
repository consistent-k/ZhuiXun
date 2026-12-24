import { Readable } from 'node:stream';

import { Hono } from 'hono';
import { z } from 'zod';

import { KeyedSerialQueue } from '@/config/atomic-json';
import { allowedOrigins } from '@/config/server';
import { fail, ok } from '@/http/respond';
import { sessionRuntime } from '@/modules/chat';
import { getConversationStore, isValidConversationId } from '@/modules/conversations';
import {
    approveFile,
    artifactVersions,
    listArtifacts,
    listTemplates,
    saveTemplate,
    templateInput,
    relocateArtifact,
    patchArtifact,
    createFileDownload,
    consumeFileDownload,
    readFileContent,
    resolveFile,
    workspaceIdentity,
    WorkspaceError,
    workspaceSummaries
} from '@/modules/workspace';

const changes = new KeyedSerialQueue();
// 同会话元数据写入按顺序执行，并与删除和回滚互斥，避免迟到的 rename 重建已删除目录。
function changeArtifact<T>(key: string, change: () => Promise<T>) {
    const id = key.split('.')[0];
    if (!isValidConversationId(id)) throw new WorkspaceError(400, '非法会话 id');
    return changes.run(id, async () => {
        const release = sessionRuntime.reserveIdle(id);
        if (!release) throw new WorkspaceError(409, '会话正在执行，请在当前轮次结束后重试');
        try {
            return await change();
        } finally {
            release();
        }
    });
}

const versionAction = z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('list') }),
    z.strictObject({ action: z.literal('read'), version: z.uuid() }),
    z.strictObject({ action: z.literal('clear'), latest: z.uuid(), confirmed: z.literal(true) }),
    z.strictObject({ action: z.literal('restore'), version: z.uuid(), confirmed: z.literal(true) }),
    z.strictObject({
        action: z.literal('edit'),
        version: z.uuid(),
        confirmed: z.literal(true),
        text: z.string().max(1024 ** 2)
    })
]);
const versionRequest = z.strictObject({ fileId: z.uuid(), operation: versionAction });

const referenceSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('workspace'),
        path: z.string().min(1).max(4096),
        name: z.string().max(200),
        turnId: z.string().max(200).optional(),
        line: z.number().int().positive().optional()
    }),
    z.object({
        kind: z.literal('attachment'),
        attachmentId: z.string().min(1).max(128),
        name: z.string().max(200),
        turnId: z.string().max(200).optional()
    })
]);

/** 文件预览走 HTTP 访问闸；ask 必须先经过 UI 的独立确认接口。 */
export function createWorkspaceRouter() {
    const router = new Hono();
    router.onError((error, c) => {
        if (error instanceof WorkspaceError) return fail(c, error.status, error.message);
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fail(c, 404, '文件不存在或已被删除');
        throw error;
    });
    router.get('/workspace-download/:token', async (c) => {
        const origin = c.req.header('origin');
        if (origin && !allowedOrigins().includes(origin)) return fail(c, 403, '来源不被允许');
        const { stream, name } = await consumeFileDownload(c.req.param('token'));
        return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
            headers: {
                'Content-Type': 'application/octet-stream',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "sandbox; default-src 'none'",
                'Referrer-Policy': 'no-referrer',
                'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`
            }
        });
    });
    router.post('/api/conversations/:id/files/:fileId/download', async (c) =>
        ok(c, await createFileDownload(c.req.param('id'), c.req.param('fileId')))
    );
    router.post('/api/workspace/artifacts/:key/versions', async (c) => {
        c.header('Cache-Control', 'no-store');
        const parsed = versionRequest.safeParse(await c.req.json().catch(() => null));
        const key = c.req.param('key');
        const id = key.split('.')[0];
        if (!isValidConversationId(id) || !parsed.success) return fail(c, 400, '成果版本参数无效或缺少确认');
        const release = sessionRuntime.reserveIdle(id);
        if (!release) return fail(c, 409, '会话正在执行，请在当前轮次结束后重试');
        try {
            return ok(c, await artifactVersions(id, key, parsed.data.fileId, parsed.data.operation));
        } finally {
            release();
        }
    });
    router.get('/api/workspace/artifacts', async (c) => {
        c.header('Cache-Control', 'no-store');
        return ok(c, await listArtifacts());
    });
    router.patch('/api/workspace/artifacts/:id', async (c) => {
        const parsed = z
            .strictObject({
                title: z.string().trim().min(1).max(200).optional(),
                favorite: z.boolean().optional(),
                linkedProjectId: z
                    .string()
                    .regex(/^[a-zA-Z0-9_-]{1,128}$/)
                    .nullable()
                    .optional()
            })
            .refine((value) => Object.keys(value).length > 0)
            .safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '成果名称或收藏状态不合法');
        const key = c.req.param('id');
        await changeArtifact(key, () => patchArtifact(key, parsed.data));
        return ok(c, { ok: true });
    });
    router.get('/api/workspace/templates', async (c) => {
        c.header('Cache-Control', 'no-store');
        return ok(c, await listTemplates());
    });
    router.post('/api/workspace/templates', async (c) => {
        const parsed = templateInput.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '请检查模板名称、要求和成果');
        return ok(c, await saveTemplate(parsed.data));
    });
    router.delete('/api/workspace/templates/:id', async (c) => {
        const id = c.req.param('id');
        if (!z.uuid().safeParse(id).success) return fail(c, 400, '模板标识无效');
        return ok(c, await saveTemplate(id));
    });
    router.post('/api/workspace/artifacts/:id/relocate', async (c) => {
        const parsed = z
            .strictObject({ path: z.string().min(1).max(4096), confirmed: z.literal(true) })
            .safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '请确认新文件位置');
        const key = c.req.param('id');
        return ok(c, await changeArtifact(key, () => relocateArtifact(key, parsed.data.path)));
    });
    router.get('/api/workspace/identity', async (c) => ok(c, await workspaceIdentity()));
    router.use('/api/conversations/:id/*', async (c, next) => {
        if (!isValidConversationId(c.req.param('id') ?? '')) return fail(c, 400, '非法会话 id');
        await next();
    });
    router.get('/api/conversations/:id/workspace', async (c) => {
        const id = c.req.param('id');
        const conversation = await getConversationStore().get(id);
        if (!conversation) return fail(c, 404, '会话不存在');
        return ok(
            c,
            await workspaceSummaries(
                id,
                new Set(conversation.messages.filter((m) => m.role === 'user').map((m) => m.id))
            )
        );
    });
    router.post('/api/conversations/:id/files/resolve', async (c) => {
        const parsed = referenceSchema.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return fail(c, 400, '文件引用不合法');
        return ok(c, await resolveFile(c.req.param('id'), parsed.data));
    });
    router.post('/api/conversations/:id/files/:fileId/approve', async (c) => {
        const body = await c.req.json().catch(() => null);
        if (body?.approved !== true) return fail(c, 400, '未确认读取');
        await approveFile(c.req.param('id'), c.req.param('fileId'), body.history === true);
        return ok(c, { approved: true });
    });
    router.get('/api/conversations/:id/files/:fileId/content', async (c) => {
        const { data, info } = await readFileContent(c.req.param('id'), c.req.param('fileId'));
        return new Response(new Uint8Array(data), {
            headers: {
                'Content-Type': info.mediaType,
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'none'",
                'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(info.name)}`
            }
        });
    });
    return router;
}
