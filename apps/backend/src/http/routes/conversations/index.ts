import { Hono } from 'hono';

import { getProvider } from '@/config/settings-store';
import { clearConversationReplays } from '@/http/conversation-cleanup';
import { fail, ok } from '@/http/respond';
import { CompactError, compactConversation, sessionRuntime } from '@/modules/chat';
import {
    ConversationConflictError,
    getCheckpointStore,
    searchConversationBodies,
    type RewindResult,
    getConversationStore,
    isValidConversationId,
    QuestionValidationError,
    type ConversationUpsert,
    type StoredMessage
} from '@/modules/conversations';
import { cleanupRuns } from '@/modules/delegation';
import { forgetSessionGoals } from '@/modules/goal';
import { listPersonas } from '@/modules/persona';
import { getTaskStore } from '@/modules/tasks';
import { discardWorkspaceTurns, revokeWorkspaceAccess } from '@/modules/workspace';
import { getLogger } from '@/platform/logging/index';

/**
 * 会话管理 REST：供前端会话仓储读写。
 * 会话真源在后端 `~/.zhuixun/sessions/`（每会话一文件 + index.json）。
 * 响应统一 `{ code, data, message }`，成功码 0。
 */

/** 边界层最必要的形状校验：畸形请求体尽早拒绝，避免脏数据落盘。parts 透明存储不解析 */
function parseUpsert(body: unknown): ConversationUpsert | null {
    if (!body || typeof body !== 'object') return null;
    const b = body as Record<string, unknown>;
    if (typeof b.title !== 'string') return null;
    if (!Array.isArray(b.messages)) return null;

    const messages: StoredMessage[] = [];
    for (const raw of b.messages) {
        if (!raw || typeof raw !== 'object') return null;
        const m = raw as Record<string, unknown>;
        if (typeof m.id !== 'string') return null;
        if (m.role !== 'user' && m.role !== 'assistant') return null;
        if (typeof m.content !== 'string') return null;
        const msg: StoredMessage = { id: m.id, role: m.role, content: m.content };
        if (typeof m.timestamp === 'number') msg.timestamp = m.timestamp;
        if (Array.isArray(m.parts)) msg.parts = m.parts as unknown[];
        // 透传 metadata（含本轮最后一步 usage 与上下文压缩标记 compaction）：前端写穿时若丢弃，
        // 刷新/切回会话后 token 用量与「上下文已压缩」分隔条都会消失。
        if (m.metadata !== undefined) msg.metadata = m.metadata;
        messages.push(msg);
    }

    // 不在路由中补当前时间，否则省略字段的更新会覆盖已存创建时间。
    const createdAt = typeof b.createdAt === 'number' ? b.createdAt : undefined;
    const projectId = typeof b.projectId === 'string' && b.projectId ? b.projectId : undefined;
    const personaId = typeof b.personaId === 'string' && b.personaId ? b.personaId : undefined;
    const base = b.baseMessageIds;
    if (base !== undefined && (!Array.isArray(base) || !base.every((key) => typeof key === 'string'))) return null;
    return {
        title: b.title,
        projectId,
        personaId,
        modelRef: typeof b.modelRef === 'string' && validModel(b.modelRef) ? b.modelRef : undefined,
        createdAt,
        messages,
        ...(base !== undefined ? { baseMessageIds: base } : {})
    };
}

function validModel(ref: string) {
    const i = ref.indexOf('/');
    return i > 0 && getProvider(ref.slice(0, i))?.models.includes(ref.slice(i + 1));
}

export function createConversationsRouter() {
    const router = new Hono();
    router.post('/api/conversations/:id/tasks/reset-corrupt', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) return fail(c, 400, '非法会话 id');
        return ok(c, await getTaskStore().resetCorrupt(id));
    });
    router.onError((error, c) => {
        if (error instanceof ConversationConflictError) return fail(c, 409, error.message);
        if (error instanceof QuestionValidationError) {
            return fail(c, error.status, error.message, error.status);
        }
        throw error;
    });

    router.get('/api/conversations', async (c) => {
        // 可选 ?projectId= 过滤：传具体 id 返回该项目会话，传 __ungrouped__ 返回未分组，不传返回全部
        const raw = c.req.query('projectId');
        let filter: string | null | undefined;
        if (raw === undefined) filter = undefined;
        else if (raw === '' || raw === '__ungrouped__') filter = null;
        else filter = raw;
        const data = await getConversationStore().list(filter);
        return ok(c, data);
    });

    // 查询词可能含用户正文，使用请求体避免写进 URL 日志。
    router.post('/api/conversations/search', async (c) => {
        const body = await c.req.json().catch(() => null);
        const query = typeof body?.query === 'string' ? body.query.trim() : '';
        if (!query || query.length > 256) return fail(c, 400, '请输入 1 至 256 个字符');
        c.header('Cache-Control', 'no-store');
        return ok(c, await searchConversationBodies(getConversationStore(), query, c.req.raw.signal));
    });

    // 变更审计日志（append-only）。必须注册在 /:id 之前，避免被参数路由捕获成 id='history'
    router.get('/api/conversations/history', async (c) => {
        const data = await getConversationStore().readHistory();
        return ok(c, data);
    });

    // 导出全部会话（JSON 包）。静态子路径，必须在 /:id 之前注册。
    router.get('/api/conversations/export', async (c) => {
        const data = await getConversationStore().exportAll();
        // 下载直接返回可导入的 JSON，避免渲染线程解析整个信封后再序列化一次。
        if (c.req.query('download') === '1') {
            c.header('Cache-Control', 'no-store');
            c.header('Content-Disposition', 'attachment; filename="conversations.json"');
            c.header('Access-Control-Expose-Headers', 'X-Conversation-Count, X-Conversation-Skipped');
            c.header('X-Conversation-Count', String(data.conversations.length));
            c.header('X-Conversation-Skipped', String(data.skipped ?? 0));
            return c.json(data);
        }
        return ok(c, data);
    });

    // 导入会话（JSON 包或会话数组）。id 冲突自动重映射为新 uuid。
    router.post('/api/conversations/import', async (c) => {
        const body = (await c.req.json().catch(() => null)) as { conversations?: unknown } | unknown[] | null;
        const conversations = Array.isArray(body) ? body : (body?.conversations ?? null);
        if (!Array.isArray(conversations)) {
            return fail(c, 400, '导入内容格式不正确');
        }
        const data = await getConversationStore().importMany(conversations);
        return ok(c, data);
    });

    router.get('/api/conversations/:id', async (c) => {
        const conv = await getConversationStore().get(c.req.param('id'));
        if (!conv) return fail(c, 404, '会话不存在');
        return ok(c, conv);
    });

    // 导出单个会话全量
    router.get('/api/conversations/:id/export', async (c) => {
        const conv = await getConversationStore().exportOne(c.req.param('id'));
        if (!conv) return fail(c, 404, '会话不存在');
        return ok(c, conv);
    });

    router.put('/api/conversations/:id', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) {
            return fail(c, 400, '非法会话 id');
        }
        const body = await c.req.json().catch(() => null);
        const upsert = parseUpsert(body);
        if (!upsert) {
            return fail(c, 400, '请求参数不合法');
        }
        if (sessionRuntime.isRemoving(id)) return fail(c, 409, '会话正在删除，无法保存');
        const data = await getConversationStore().upsert(id, upsert);
        return ok(c, data);
    });

    // 移动会话到项目（轻量，不传 messages）。projectId 为 null 表示移出到未分组。
    // 仅改 projectId 单字段 → 用 PATCH（与全量 upsert 的 PUT /:id 区分）。
    router.patch('/api/conversations/:id/project', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) {
            return fail(c, 400, '非法会话 id');
        }
        const body = (await c.req.json().catch(() => null)) as { projectId?: unknown; expected?: unknown } | null;
        // 解析失败和缺字段不能被当作移出项目，仍兼容显式传空串的旧客户端。
        if (!body || (body.projectId !== null && typeof body.projectId !== 'string')) {
            return fail(c, 400, '请指定项目或传入 null 移至未分组');
        }
        const rawPid = body.projectId;
        const projectId = typeof rawPid === 'string' && rawPid ? rawPid : null;
        const expected = body.expected;
        if (expected !== undefined && expected !== null && typeof expected !== 'string')
            return fail(c, 400, '原值格式错误');
        const data = await getConversationStore().updateProjectId(id, projectId, expected);
        if (!data) return fail(c, 404, '会话不存在');
        return ok(c, data);
    });

    router.patch('/api/conversations/:id/model', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) return fail(c, 400, '非法会话 id');
        const body = await c.req.json<{ modelRef?: unknown; expected?: unknown }>().catch(() => null);
        if (!body || (body.modelRef !== null && (typeof body.modelRef !== 'string' || !validModel(body.modelRef))))
            return fail(c, 400, '请选择已添加的模型');
        const expected = body.expected;
        if (expected !== undefined && expected !== null && typeof expected !== 'string')
            return fail(c, 400, '原值格式错误');
        const data = await getConversationStore().updateModelRef(id, body.modelRef, expected);
        if (!data) return fail(c, 404, '会话不存在');
        return ok(c, data);
    });

    // 设置/清除会话级表达风格覆盖。personaId=null 表示回到跟随全局默认。
    router.patch('/api/conversations/:id/persona', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) {
            return fail(c, 400, '非法会话 id');
        }
        const body = (await c.req.json().catch(() => null)) as { personaId?: unknown; expected?: unknown } | null;
        if (!body || (body.personaId !== null && typeof body.personaId !== 'string')) {
            return fail(c, 400, '请求参数不合法');
        }
        const personaId = typeof body.personaId === 'string' && body.personaId ? body.personaId : null;
        if (personaId && !listPersonas().items.some((item) => item.id === personaId)) {
            return fail(c, 400, '风格不存在');
        }
        const expected = body.expected;
        if (expected !== undefined && expected !== null && typeof expected !== 'string')
            return fail(c, 400, '原值格式错误');
        const data = await getConversationStore().updatePersonaId(id, personaId, expected);
        if (!data) return fail(c, 404, '会话不存在');
        return ok(c, data);
    });

    // 重命名会话（轻量，不传 messages）。手动改名置 titleAuto 锁，使其不被整单写穿覆盖、也不再被首轮 AI 标题覆盖。
    // 仅改 title 单字段 → 用 PATCH（与全量 upsert 的 PUT /:id 区分）。
    router.patch('/api/conversations/:id/title', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) {
            return fail(c, 400, '非法会话 id');
        }
        const body = (await c.req.json().catch(() => null)) as { title?: unknown; expected?: unknown } | null;
        const title = typeof body?.title === 'string' ? body.title.trim() : '';
        if (!title) {
            return fail(c, 400, '标题不能为空');
        }
        const expected = body?.expected;
        if (expected !== undefined && typeof expected !== 'string') return fail(c, 400, '原标题格式错误');
        const data = await getConversationStore().updateTitle(id, title, { auto: true, expected });
        if (!data) return fail(c, 404, '会话不存在');
        return ok(c, data);
    });

    router.post('/api/conversations/:id/rewind-preview', async (c) => {
        const id = c.req.param('id');
        const body = await c.req.json().catch(() => null);
        if (!isValidConversationId(id) || typeof body?.toMessageId !== 'string' || !body.toMessageId)
            return fail(c, 400, '无效的会话或消息');
        if (sessionRuntime.isBusy(id)) return fail(c, 409, '请先等待当前轮次结束');
        const conversation = await getConversationStore().get(id);
        const ids = conversation?.messages.filter((m) => m.role === 'user').map((m) => m.id) ?? [];
        const start = ids.indexOf(body.toMessageId);
        if (start < 0 || new Set(ids).size !== ids.length) return fail(c, 404, '无法定位回滚轮次');
        const turns = ids.slice(start);
        const files = await getCheckpointStore().preview(id, turns);
        return ok(c, { turns, files });
    });

    // 回滚到指定用户消息：还原该消息所在用户轮及其后 Write/Edit 触碰的文件，并把对话截断到该消息之前。
    // 先还文件再截消息，返回受影响文件清单（restored/deleted/skipped）与截断后的会话元信息。
    router.post('/api/conversations/:id/rewind', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) {
            return fail(c, 400, '非法会话 id');
        }
        const body = (await c.req.json().catch(() => null)) as {
            toMessageId?: unknown;
            expectedTurns?: unknown;
        } | null;
        const toMessageId = typeof body?.toMessageId === 'string' ? body.toMessageId : '';
        if (!toMessageId) {
            return fail(c, 400, '缺少 toMessageId');
        }
        const release = sessionRuntime.reserveIdle(id);
        if (!release) return fail(c, 409, '会话正在处理其他操作，请稍后再回滚');
        try {
            let files: RewindResult | undefined;
            const removed = new Set<string>();
            const meta = await getConversationStore().truncateFrom(id, toMessageId, async (turns) => {
                // 确认对话框打开期间可能已经追加新轮次，不能越过用户确认的范围。
                const expected = body?.expectedTurns;
                if (
                    expected !== undefined &&
                    (!Array.isArray(expected) ||
                        expected.length !== turns.length ||
                        turns.some((turn, i) => expected[i] !== turn))
                )
                    throw new ConversationConflictError('会话已更新，请重新确认回滚范围');
                await clearConversationReplays([id]);
                files = await getCheckpointStore().rewind(id, turns);
                for (const turn of turns) removed.add(turn);
            });
            if (!meta || !files) return fail(c, 404, '会话或目标用户消息不存在');
            // 回滚后旧目标依据的上下文可能已失效，不能在释放锁时自动续跑。
            forgetSessionGoals(id);
            revokeWorkspaceAccess(id, removed);
            await cleanupRuns(id, true);
            // 历史和文件已回滚，摘要清理异常不能让客户端继续使用回滚前的历史。
            await discardWorkspaceTurns(id, removed).catch((err) =>
                getLogger('Workspace').warn('回滚后的摘要清理失败', { id, err })
            );
            return ok(c, { meta, files });
        } finally {
            release();
        }
    });

    // 手动压缩上下文（/compact）：写检查点供下一轮使用；生成中 409，无可压缩内容返回 changed=false
    router.post('/api/conversations/:id/compact', async (c) => {
        const body = (await c.req.json().catch(() => ({}))) as { instructions?: unknown } | null;
        const raw = body?.instructions;
        if (raw !== undefined && (typeof raw !== 'string' || raw.length > 2000)) {
            return fail(c, 400, 'instructions 必须是不超过 2000 字的字符串');
        }
        try {
            return ok(c, await compactConversation(c.req.param('id'), raw));
        } catch (error) {
            if (error instanceof CompactError) return fail(c, error.status, error.message, error.status);
            throw error;
        }
    });

    router.delete('/api/conversations/:id', async (c) => {
        const id = c.req.param('id');
        if (!isValidConversationId(id)) return fail(c, 400, '非法会话 id');
        const result = await sessionRuntime.removeIdle(id, async () => {
            await clearConversationReplays([id]);
            await getConversationStore().delete(id);
            revokeWorkspaceAccess(id);
            forgetSessionGoals(id);
            await cleanupRuns(id);
        });
        if (!result) return fail(c, 409, '会话正在处理其他操作，请结束后再删除');
        return ok(c, { id });
    });

    router.delete('/api/conversations', async (c) => {
        const result = await sessionRuntime.removeIdle(undefined, async () => {
            let removed: readonly string[] = [];
            const count = await getConversationStore().clear(async (ids) => {
                await clearConversationReplays(ids);
                removed = ids;
            });
            for (const id of removed) revokeWorkspaceAccess(id);
            forgetSessionGoals();
            await cleanupRuns();
            return count;
        });
        if (!result) return fail(c, 409, '仍有会话正在处理其他操作，请结束后再清空');
        return ok(c, { cleared: result.value });
    });

    return router;
}
