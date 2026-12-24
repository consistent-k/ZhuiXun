import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { ApiResponse, ArtifactEntry } from '@zhuixun/shared';
import { afterEach, expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { createConversationsRouter } from '@/http/routes/conversations';
import { createWorkspaceRouter } from '@/http/routes/workspace';
import { sessionRuntime } from '@/modules/chat';
import { getConversationStore } from '@/modules/conversations';
import { getProjectStore } from '@/modules/projects';
import { beginWorkspace, createWorkspaceTools, updateWorkspace } from '@/modules/workspace';

const router = createWorkspaceRouter();
const conversations = createConversationsRouter();
const base = '/api/workspace/artifacts';

afterEach(async () => {
    await conversations.request('/api/conversations', { method: 'DELETE' });
});

async function list() {
    const response = await router.request(base);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.json()) as ApiResponse<ArtifactEntry[]>;
    expect(body.code).toBe(0);
    expect(body.data).toBeInstanceOf(Array);
    return body.data!;
}

function patch(id: string, body: unknown) {
    return router.request(base + '/' + id, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
}

async function prepare(projectId?: string, taskId?: string) {
    const conversationId = randomUUID();
    const turnId = randomUUID();
    const root = path.join(paths.sessionsDir(), 'files-' + conversationId);
    await fs.mkdir(root, { recursive: true });
    await getConversationStore().upsert(conversationId, {
        title: '调研',
        projectId,
        createdAt: Date.now(),
        messages: [{ id: turnId, role: 'user', content: '生成报告' }]
    });
    await beginWorkspace(conversationId, turnId, root, [], true, taskId);
    const file = path.join(root, 'report.md');
    await fs.writeFile(file, '正文不随列表返回');
    const tool = createWorkspaceTools(conversationId, turnId).register_artifact;
    const register = async () => {
        const result = await tool.execute!(
            { path: 'report.md' },
            { toolCallId: randomUUID(), messages: [], context: {} }
        );
        expect(result).toMatchObject({ ok: true });
    };
    return { conversationId, turnId, file, register };
}

it('只归集正式登记的工作区文件，重复登记去重，列表不携带正文和授权', async () => {
    const { conversationId, turnId, file, register } = await prepare('project-1', 'task-1');
    await updateWorkspace(conversationId, turnId, (turn) => {
        turn.files.push(file);
        turn.summary.changedPaths.push(file);
        turn.summary.artifacts.push({ kind: 'attachment', attachmentId: randomUUID(), name: '附件' });
    });
    expect(await list()).toEqual([]);
    await register();
    await register();
    const entries = await list();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
        conversationId,
        turnId,
        conversationTitle: '调研',
        projectId: 'project-1',
        taskId: 'task-1',
        title: 'report.md',
        favorite: false,
        updatedAt: expect.any(Number),
        reference: { kind: 'workspace', name: 'report.md', turnId }
    });
    expect(JSON.stringify(entries)).not.toMatch(/正文不随列表返回|fileId|approvalRequired/);
});

it('不同会话同名成果相互隔离，并发收藏和改名不丢更新、不移动文件', async () => {
    const first = await prepare();
    const second = await prepare();
    await first.register();
    await second.register();
    const entries = await list();
    expect(entries).toHaveLength(2);
    const entry = entries.find((item) => item.conversationId === first.conversationId)!;
    const other = entries.find((item) => item.conversationId === second.conversationId)!;
    expect(entry.id).not.toBe(other.id);
    const results = await Promise.all([patch(entry.id, { title: '最终报告' }), patch(entry.id, { favorite: true })]);
    for (const response of results) {
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ code: 0, data: { ok: true } });
    }
    const updated = await list();
    expect(updated).toContainEqual(
        expect.objectContaining({ id: entry.id, title: '最终报告', favorite: true, reference: entry.reference })
    );
    expect(updated).toContainEqual(other);
    expect(await fs.readFile(first.file, 'utf8')).toBe('正文不随列表返回');
});

it.each(['删除', '回滚'])('%s后旧成果不再可见，迟到的改名不能恢复记录', async (mode) => {
    const { conversationId, turnId, register } = await prepare();
    await register();
    const [entry] = await list();
    const url = '/api/conversations/' + conversationId;
    const response =
        mode === '删除'
            ? await conversations.request(url, { method: 'DELETE' })
            : await conversations.request(url + '/rewind', {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ toMessageId: turnId })
              });
    expect(response.status).toBe(200);
    expect(await list()).toEqual([]);
    expect((await patch(entry.id, { title: '迟到更新' })).status).toBe(404);
    expect(await list()).toEqual([]);
});

it('拒绝非法参数和篡改文件引用，原记录不变', async () => {
    const { register } = await prepare();
    await register();
    const [entry] = await list();
    for (const body of [
        {},
        { title: '   ' },
        { favorite: 'true' },
        { title: '新名', reference: { path: 'other' } },
        null
    ]) {
        expect((await patch(entry.id, body)).status).toBe(400);
    }
    expect(await list()).toEqual([entry]);
});

it('成果引用只能由来源会话解析，替换为其他会话的有效轮次也不能跨目录读取', async () => {
    const source = await prepare();
    const target = await prepare();
    await source.register();
    const [entry] = await list();
    const resolve = (session: typeof source) =>
        router.request('/api/conversations/' + session.conversationId + '/files/resolve', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...entry.reference, turnId: session.turnId })
        });
    expect((await resolve(source)).status).toBe(200);
    expect((await resolve(target)).status).toBe(403);
});

it('损坏的工作区快照不阻塞其他会话成果，也不会被覆盖', async () => {
    const healthy = await prepare();
    const broken = await prepare();
    await healthy.register();
    await broken.register();
    const snapshot = path.join(paths.sessionsDir(), broken.conversationId, 'workspace.json');
    await fs.writeFile(snapshot, '{broken');
    expect(await list()).toEqual([expect.objectContaining({ conversationId: healthy.conversationId })]);
    expect(await fs.readFile(snapshot, 'utf8')).toBe('{broken');
});

it('模板仅保存任务要求与成果指针，拒绝正文、过期和伪造的引用', async () => {
    const doc = await prepare();
    await doc.register();
    const [entry] = await list();
    const url = '/api/workspace/templates';
    const save = (body: unknown) =>
        router.request(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
    const input = { name: '周报', instruction: '概括主要进展', artifactIds: [entry.id] };
    expect((await save({ ...input, text: '不应持久化' })).status).toBe(400);
    expect((await save({ ...input, artifactIds: [entry.id + 'x'] })).status).toBe(400);
    const result = await save(input);
    expect(result.status).toBe(200);
    const body = (await result.json()) as { data: { id: string }[] };
    expect(body.data).toEqual([{ ...input, id: expect.any(String) }]);
    expect(await (await router.request(url)).json()).toMatchObject({ data: body.data });
    await conversations.request('/api/conversations/' + doc.conversationId, { method: 'DELETE' });
    expect((await save(input)).status).toBe(404);
    expect(await (await router.request(url + '/' + body.data[0].id, { method: 'DELETE' })).json()).toMatchObject({
        data: []
    });
});

it('重新定位只登记来源范围内的新文件，保留原始登记并隔离授权', async () => {
    const doc = await prepare();
    const other = await prepare();
    await doc.register();
    const [entry] = await list();
    const move = (file: string, confirmed = true) =>
        router.request(base + '/' + entry.id + '/relocate', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: file, confirmed })
        });
    expect((await move(doc.file, false)).status).toBe(400);
    expect((await move(doc.file)).status).toBe(409);
    const moved = path.join(path.dirname(doc.file), 'renamed.md');
    await fs.rename(doc.file, moved);
    expect((await move(other.file)).status).toBe(403);
    expect((await move(moved)).status).toBe(200);
    const next = await list();
    expect(next).toHaveLength(2);
    const replacement = next.find((item) => item.id !== entry.id)!;
    expect(replacement.reference.name).toBe('renamed.md');
    expect(next.find((item) => item.id === entry.id)?.replacementId).toBe(replacement.id);
    expect(replacement.favorite).toBe(false);
});

it('关联项目仅用于归档，不更改来源项目、路径或权限', async () => {
    const doc = await prepare();
    await doc.register();
    const [entry] = await list();
    const projectId = randomUUID();
    expect((await patch(entry.id, { linkedProjectId: projectId })).status).toBe(404);
    await getProjectStore().upsert(projectId, { name: '归档' });
    expect((await patch(entry.id, { linkedProjectId: projectId })).status).toBe(200);
    const [linked] = await list();
    expect(linked.linkedProjectId).toBe(projectId);
    expect(linked.projectId).toBeUndefined();
    expect(linked.reference).toEqual(entry.reference);
    expect((await patch(entry.id, { linkedProjectId: null })).status).toBe(200);
    expect((await list())[0].linkedProjectId).toBeNull();
    await getProjectStore().hardDelete(projectId);
});
it('移除会话期间不能重新登记位置或回写成果元数据', async () => {
    const doc = await prepare();
    await doc.register();
    const [entry] = await list();
    await sessionRuntime.removeIdle(doc.conversationId, async () => {
        expect((await patch(entry.id, { favorite: true })).status).toBe(409);
        const res = await router.request(base + '/' + entry.id + '/relocate', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ confirmed: true, path: 'new.md' })
        });
        expect(res.status).toBe(409);
    });
    expect(await list()).toEqual([entry]);
});

it.each(['版本号', '轮次', '登记时间', '版本索引'])(
    '缺少当前格式要求的%s时拒绝读取和写回，不补造数据',
    async (field) => {
        const doc = await prepare();
        await doc.register();
        const [entry] = await list();
        const file = path.join(paths.sessionsDir(), doc.conversationId, 'workspace.json');
        const data = JSON.parse(await fs.readFile(file, 'utf8'));
        expect(data.version).toBe(2);
        if (field === '版本号') data.version = 1;
        if (field === '轮次') delete data.turns[0].summary.artifacts[0].turnId;
        if (field === '登记时间') delete data.turns[0].registeredAt[entry.id];
        if (field === '版本索引') delete data.versions;
        const raw = JSON.stringify(data);
        await fs.writeFile(file, raw);
        expect(await list()).toEqual([]);
        await expect(beginWorkspace(doc.conversationId, randomUUID(), '/workspace', [], true)).rejects.toThrow();
        expect(await fs.readFile(file, 'utf8')).toEqual(raw);
    }
);
