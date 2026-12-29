import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { ApiResponse, ArtifactHistory } from '@zhuixun/shared';
import { afterEach, expect, it, vi } from 'vitest';

import { createShellTools } from '@/agent/tools/shell/shell-tools';
import { paths } from '@/config/paths';
import { createConversationsRouter } from '@/http/routes/conversations';
import { createWorkspaceRouter } from '@/http/routes/workspace';
import { getConversationStore } from '@/modules/conversations';
import { getPolicyEngine } from '@/modules/permission';
import {
    desktopFileLocation,
    commandSources,
    artifactWriteRecorder,
    beginWorkspace,
    createWorkspaceTools,
    discardWorkspaceTurns,
    listArtifacts,
    observeWorkspacePart,
    readWorkspace,
    updateWorkspace,
    resolveFile
} from '@/modules/workspace';

const router = createWorkspaceRouter();
afterEach(async () => {
    vi.restoreAllMocks();
    await createConversationsRouter().request('/api/conversations', { method: 'DELETE' });
});
async function fixture() {
    const id = randomUUID(),
        turnId = randomUUID();
    const root = path.join(paths.sessionsDir(), 'files-' + id);
    await fs.mkdir(root, { recursive: true });
    await getConversationStore().upsert(id, {
        title: '测试',
        messages: [{ id: turnId, role: 'user', content: '生成文件' }]
    });
    await beginWorkspace(id, turnId, root, [], true);
    const file = path.join(root, 'report.md');
    await fs.writeFile(file, 'v1');
    await createWorkspaceTools(id, turnId).register_artifact.execute!(
        { path: 'report.md' },
        { toolCallId: randomUUID(), messages: [], context: {} }
    );
    const [entry] = await listArtifacts();
    const resolve = async () => (await resolveFile(id, entry.reference)).fileId;
    const send = (fileId: string, operation: object) =>
        router.request('/api/workspace/artifacts/' + entry.id + '/versions', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ fileId, operation })
        });
    const list = async (fileId: string) => {
        const r = await send(fileId, { action: 'list' });
        expect(r.status).toBe(200);
        return ((await r.json()) as ApiResponse<ArtifactHistory>).data!;
    };
    const files = async () =>
        (await fs.readdir(path.join(paths.sessionsDir(), id))).filter((f) => f.startsWith('artifact-'));
    return { id, turnId, file, resolve, send, list, files };
}

it('登记建档，冲突拒绝，编辑、恢复与清理同步删除磁盘快照', async () => {
    const { file, resolve, send, list, files, id, turnId } = await fixture();
    const first = await resolve();
    const original = (await list(first)).versions[0];
    expect(original.source).toBe('register');
    const edit = { action: 'edit', version: original.id, text: 'v2', confirmed: true };
    expect((await send(first, { ...edit, confirmed: false })).status).toBe(400);
    expect((await send(await resolve(), edit)).status).toBe(409);
    expect((await send(first, edit)).status).toBe(200);
    expect(await fs.readFile(file, 'utf8')).toBe('v2');
    const second = await resolve();
    expect((await list(second)).versions).toHaveLength(2);
    const restore = { action: 'restore', version: original.id, confirmed: true };
    await fs.writeFile(file, 'external');
    expect((await send(second, restore)).status).toBe(409);
    expect(await fs.readFile(file, 'utf8')).toBe('external');
    const third = await resolve();
    expect((await list(third)).versions[0].source).toBe('external');
    expect((await send(third, restore)).status).toBe(200);
    expect(await fs.readFile(file, 'utf8')).toBe('v1');
    const fourth = await resolve();
    const latest = (await list(fourth)).versions[0];
    expect(latest.source).toBe('restore');
    expect(await files()).toHaveLength(4);
    expect((await send(fourth, { action: 'clear', latest: latest.id, confirmed: true })).status).toBe(200);
    expect(await files()).toHaveLength(1);
    expect((await send(fourth, { action: 'read', version: original.id })).status).toBe(404);
    await discardWorkspaceTurns(id, new Set([turnId]));
    expect(await files()).toHaveLength(0);
});

it.each(['Edit', 'Write'])('拒绝 %s 权限时不得覆盖文件', async (tool) => {
    const { resolve, list, send, file } = await fixture();
    const ticket = await resolve();
    const version = (await list(ticket)).versions[0].id;
    const policy = vi.spyOn(getPolicyEngine(), 'evaluate').mockImplementation(async (name) => ({
        decision: name === tool ? 'deny' : 'allow',
        reason: 'test',
        source: 'user'
    }));
    expect((await send(ticket, { action: 'edit', version, text: 'v2', confirmed: true })).status).toBe(403);
    expect(policy.mock.calls.some(([name]) => name === tool)).toBe(true);
    expect(await fs.readFile(file, 'utf8')).toBe('v1');
});

it('普通预览确认不能代替历史授权，拒绝后旧票据不可复用', async () => {
    const { resolve, list, send, id } = await fixture();
    const policy = vi
        .spyOn(getPolicyEngine(), 'evaluate')
        .mockResolvedValue({ decision: 'ask', reason: 'test', source: 'user' });
    const fileId = await resolve();
    const approve = (history: boolean) =>
        router.request('/api/conversations/' + id + '/files/' + fileId + '/approve', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ approved: true, history })
        });
    await expect(desktopFileLocation(id, fileId)).rejects.toMatchObject({ status: 428 });
    await approve(false);
    await expect(desktopFileLocation(id, fileId)).resolves.toEqual(expect.any(String));
    await expect(desktopFileLocation(randomUUID(), fileId)).rejects.toMatchObject({ status: 410 });
    expect((await send(fileId, { action: 'list' })).status).toBe(428);
    await approve(true);
    const version = (await list(fileId)).versions[0].id;
    policy.mockResolvedValue({ decision: 'deny', reason: 'test', source: 'user' });
    await expect(desktopFileLocation(id, fileId)).rejects.toMatchObject({ status: 403 });
    expect((await send(fileId, { action: 'read', version })).status).toBe(403);
});

it('容量上限淘汰最旧记录，两个并发覆盖只有一个可以成功', async () => {
    const { resolve, list, send, file, files } = await fixture();
    for (let n = 0; n < 21; n++) {
        await fs.writeFile(file, 'iteration ' + n);
        await list(await resolve());
    }
    expect(await files()).toHaveLength(20);
    const ticket = await resolve();
    const version = (await list(ticket)).versions[0].id;
    const results = await Promise.all(
        ['A', 'B'].map((text) => send(ticket, { action: 'edit', version, text, confirmed: true }))
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
});

it('同一路径连续 Write/Edit 逐次建档，重放流不采集外部变化，回滚只清除此轮快照', async () => {
    const { file, id, resolve, send, list, files } = await fixture();
    const next = randomUUID();
    const root = path.dirname(file);
    await beginWorkspace(id, next, root, [], true);
    const tools = await createShellTools(root, { primaryDir: root, recordAfterWrite: artifactWriteRecorder(id, next) });
    const options = () => ({ toolCallId: randomUUID(), messages: [], context: {} });
    const edit = { file_path: file, old_string: 'v2', new_string: 'v3' };
    await Promise.all([
        tools.Write.execute!({ path: 'report.md', content: 'v2' }, options()),
        tools.Edit.execute!(edit, options()),
        tools.Write.execute!({ path: file, content: 'v4' }, options()),
        tools.Write.execute!({ path: file, content: 'v4' }, options())
    ]);
    await expect(tools.Edit.execute!(edit, options())).rejects.toThrow('old_string');
    const ticket = await resolve();
    const history = await list(ticket);
    expect(history.versions.map((v) => v.source)).toEqual(['agent', 'agent', 'agent', 'register']);
    for (const [index, version] of history.versions.entries()) {
        const response = await send(ticket, { action: 'read', version: version.id });
        expect(await response.json()).toMatchObject({ data: { text: 'v' + (4 - index) } });
    }
    await fs.writeFile(file, 'external');
    const result = {
        type: 'tool-result',
        toolName: 'Edit',
        toolCallId: 'edit',
        input: edit,
        output: { success: true }
    } as Parameters<typeof observeWorkspacePart>[2];
    await observeWorkspacePart(id, next, result);
    expect(await files()).toHaveLength(4);
    await discardWorkspaceTurns(id, new Set([next]));
    expect(await files()).toHaveLength(1);
    expect((await readWorkspace(id)).versions[0].source).toBe('register');
});

it('损坏的版本索引不会覆盖原清单或删除快照', async () => {
    const { id, turnId, files } = await fixture();
    const state = await readWorkspace(id);
    state.versions[0].id = '../broken';
    const source = JSON.stringify(state);
    const target = path.join(paths.sessionsDir(), id, 'workspace.json');
    await fs.writeFile(target, source);
    await expect(updateWorkspace(id, turnId, () => {})).rejects.toThrow('版本索引损坏');
    expect(await fs.readFile(target, 'utf8')).toBe(source);
    expect(await files()).toHaveLength(1);
});

it.each(['写入失败', '外部修改', '成功'])('原子发布时%s，保留原文件权限且不残留临时文件', async (mode) => {
    const { file, resolve, list, send } = await fixture();
    await fs.chmod(file, 0o640);
    const before = await fs.stat(file);
    const ticket = await resolve();
    const version = (await list(ticket)).versions[0].id;
    const open = fs.open.bind(fs);
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
        const h = await open(...args);
        if (String(args[0]).endsWith('.tmp') && String(args[0]).includes('.artifact-')) {
            if (mode === '写入失败')
                vi.spyOn(h, 'sync').mockRejectedValue(Object.assign(new Error('磁盘已满'), { code: 'ENOSPC' }));
            if (mode === '外部修改') await fs.writeFile(file, '外部编辑');
        }
        return h;
    });
    const r = await send(ticket, { action: 'edit', version, text: '替换', confirmed: true });
    expect(r.status).toBe(mode === '成功' ? 200 : mode === '外部修改' ? 409 : 500);
    expect(await fs.readFile(file, 'utf8')).toBe(mode === '成功' ? '替换' : mode === '外部修改' ? '外部编辑' : 'v1');
    expect((await fs.stat(file)).mode).toBe(before.mode);
    expect(await fs.readdir(path.dirname(file))).toEqual(['report.md']);
});

it('只登记成功命令明确标记的网页，去重并忽略异常链接', () => {
    const line = 'ZHUIXUN_SOURCE {"url":"https://example.org/page","title":"文章"}';
    const output = {
        exitCode: 0,
        stdout: line,
        stderr: [
            'https://example.org/other',
            line,
            'ZHUIXUN_SOURCE {',
            line.replace('https:', 'file:'),
            line.replace('example', 'user@example')
        ].join('\n')
    };
    expect([...commandSources(output)]).toEqual([['https://example.org/page', '文章']]);
    expect(commandSources({ ...output, exitCode: 1 }).size).toBe(0);
});

it('部分失败的批量领取仍登记成功读取的网页，去重并过滤非公开链接', async () => {
    const { file, id } = await fixture();
    const turn = randomUUID();
    await beginWorkspace(id, turn, path.dirname(file), [], true);
    const source = { url: 'https://example.org/article', title: '文章' };
    await observeWorkspacePart(id, turn, {
        type: 'tool-result',
        toolName: 'wait_agent',
        toolCallId: 'wait',
        input: { all: true },
        output: {
            ok: false,
            results: [
                { ok: false, sources: [source, { url: 'file:///tmp/test' }] },
                { ok: true, sources: [source] }
            ]
        }
    } as Parameters<typeof observeWorkspacePart>[2]);
    expect((await readWorkspace(id)).turns.find((x) => x.summary.turnId === turn)?.summary.sources).toEqual([
        { id: source.url, url: source.url, name: '文章' }
    ]);
});
