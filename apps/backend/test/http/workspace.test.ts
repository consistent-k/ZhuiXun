import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { WorkspaceFileView } from '@zhuixun/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { paths } from '@/config/paths';
import { createConversationsRouter } from '@/http/routes/conversations';
import { createWorkspaceRouter } from '@/http/routes/workspace';
import { getConversationStore } from '@/modules/conversations';
import { getPolicyEngine } from '@/modules/permission';
import {
    beginWorkspace,
    createWorkspaceTools,
    readWorkspace,
    updateWorkspace,
    workspaceIdentity
} from '@/modules/workspace';

const router = createWorkspaceRouter();
let id: string;
let turnId: string;
let root: string;
async function resolve(file: string, session = id) {
    const response = await router.request(`/api/conversations/${session}/files/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'workspace', path: file, name: path.basename(file), turnId })
    });
    return { status: response.status, body: (await response.json()) as { code: number; data: WorkspaceFileView } };
}
const content = (file: WorkspaceFileView, session = id) =>
    router.request(`/api/conversations/${session}/files/${file.fileId}/content`);

beforeEach(async () => {
    id = randomUUID();
    turnId = randomUUID();
    root = path.join(paths.sessionsDir(), `test-files-${id}`);
    await fs.mkdir(root, { recursive: true });
    await getConversationStore().upsert(id, {
        title: '预览测试',
        createdAt: Date.now(),
        messages: [{ id: turnId, role: 'user', content: '报告', parts: [{ type: 'text', text: '报告' }] }]
    });
    await beginWorkspace(id, turnId, root, [], true);
});

describe('workspace HTTP 文件边界', () => {
    it('读取文本，拒绝跨会话 ticket，端口无关的身份保持不变', async () => {
        await fs.writeFile(path.join(root, 'report.md'), '# 报告');
        const { body } = await resolve('report.md');
        expect(body.data.preview).toBe('markdown');
        expect(await (await content(body.data)).text()).toBe('# 报告');
        expect((await content(body.data, randomUUID())).status).toBe(410);
        const a = await workspaceIdentity();
        const b = await workspaceIdentity();
        expect(a).toEqual(b);
    });
    it('拒绝路径穿越和目录符号链接逃逸', async () => {
        const outside = path.join(paths.sessionsDir(), `outside-${id}.txt`);
        await fs.writeFile(outside, 'private');
        expect((await resolve(outside)).status).toBe(403);
        await fs.symlink(outside, path.join(root, 'alias.txt'));
        expect((await resolve('alias.txt')).status).toBe(403);
    });
    it('ask 确认前不返回正文，确认仅绑定本次版本，deny 不可绕过', async () => {
        const policy = vi
            .spyOn(getPolicyEngine(), 'evaluate')
            .mockResolvedValue({ decision: 'ask', reason: 'test', source: 'user' });
        try {
            await fs.writeFile(path.join(root, 'report.txt'), 'v1');
            const { body } = await resolve('report.txt');
            expect(body.data.approvalRequired).toBe(true);
            expect((await content(body.data)).status).toBe(428);
            const url = `/api/conversations/${id}/files/${body.data.fileId}/approve`;
            expect(
                (
                    await router.request(url, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ approved: true })
                    })
                ).status
            ).toBe(200);
            expect(await (await content(body.data)).text()).toBe('v1');
            policy.mockResolvedValue({ decision: 'deny', reason: 'deny', source: 'user' });
            expect((await content(body.data)).status).toBe(403);
        } finally {
            policy.mockRestore();
        }
    });
    it('拒绝解析后替换的文件、超限和伪装 PDF', async () => {
        await fs.writeFile(path.join(root, 'report.txt'), 'before');
        const first = await resolve('report.txt');
        await fs.writeFile(path.join(root, 'report.txt'), 'after changed');
        expect((await content(first.body.data)).status).toBe(409);
        await fs.writeFile(path.join(root, 'big.txt'), Buffer.alloc(1024 ** 2 + 1, 65));
        const big = await resolve('big.txt');
        expect(big.body.data.tooLarge).toBe(true);
        expect((await content(big.body.data)).status).toBe(413);
        await fs.writeFile(path.join(root, 'fake.pdf'), '<script>bad</script>');
        expect((await content((await resolve('fake.pdf')).body.data)).status).toBe(415);
    });
    it('超限文件经一次性下载能力流式下载，链接不能复用', async () => {
        const data = Buffer.alloc(1024 ** 2 + 10, 65);
        await fs.writeFile(path.join(root, 'large.txt'), data);
        const { body } = await resolve('large.txt');
        const result = await router.request(`/api/conversations/${id}/files/${body.data.fileId}/download`, {
            method: 'POST'
        });
        const { data: ticket } = (await result.json()) as { data: { url: string } };
        const download = await router.request(ticket.url);
        expect(download.headers.get('content-disposition')).toContain('attachment;');
        expect((await download.arrayBuffer()).byteLength).toBe(data.byteLength);
        expect((await router.request(ticket.url)).status).toBe(410);
    });
    it('空产物不会出现在交付清单，写入后可重新登记', async () => {
        const file = path.join(root, 'result.xlsx');
        const tool = createWorkspaceTools(id, turnId).register_artifact;
        const register = () =>
            tool.execute!({ path: 'result.xlsx' }, { toolCallId: 'deliver', messages: [], context: {} });
        await fs.writeFile(file, '');
        expect(await register()).toMatchObject({ ok: false, error: expect.stringContaining('为空') });
        expect((await readWorkspace(id)).turns[0].summary.artifacts).toHaveLength(0);
        await fs.writeFile(file, 'content');
        expect(await register()).toMatchObject({ ok: true });
        expect((await readWorkspace(id)).turns[0].summary.artifacts).toHaveLength(1);
    });
    it('并发快照串行合并，产物登记验证文件且不自动登记源码', async () => {
        await Promise.all(
            ['one', 'two'].map((name) =>
                updateWorkspace(id, turnId, (turn) => {
                    turn.summary.sources.push({ id: name, name });
                })
            )
        );
        expect((await readWorkspace(id)).turns[0].summary.sources).toHaveLength(2);
        await fs.writeFile(path.join(root, 'deliver.md'), '# 交付');
        const tools = createWorkspaceTools(id, turnId);
        const result = await tools.register_artifact.execute!(
            { path: 'deliver.md' },
            { toolCallId: 'register-1', messages: [], context: {} }
        );
        expect(result).toMatchObject({ ok: true });
        const response = await router.request(`/api/conversations/${id}/workspace`);
        expect(((await response.json()) as { data: { artifacts: unknown[] }[] }).data[0].artifacts).toHaveLength(1);
    });
});

it.each(['delete', 'clear', 'rewind'])('移除会话或轮次后，同名重建不能复用旧预览和下载 %s', async (mode) => {
    const conversations = createConversationsRouter();
    await fs.writeFile(path.join(root, 'report.txt'), '原始报告');
    const file = (await resolve('report.txt')).body.data;
    const result = await router.request(`/api/conversations/${id}/files/${file.fileId}/download`, { method: 'POST' });
    const { data: download } = (await result.json()) as { data: { url: string } };
    const response =
        mode === 'rewind'
            ? await conversations.request(`/api/conversations/${id}/rewind`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ toMessageId: turnId })
              })
            : await conversations.request('/api/conversations' + (mode === 'clear' ? '' : '/' + id), {
                  method: 'DELETE'
              });
    expect(response.status).toBe(200);
    expect((await readWorkspace(id)).turns).toEqual([]);
    await getConversationStore().appendMessages(id, [{ id: turnId, role: 'user', content: '重新生成' }]);
    await beginWorkspace(id, turnId, root, [], true);
    expect((await content(file)).status).toBe(410);
    expect((await router.request(download.url)).status).toBe(410);
    expect(await (await content((await resolve('report.txt')).body.data)).text()).toBe('原始报告');
});

it('回滚仅清除撤销轮次的摘要和预览，保留早先文件与工作目录', async () => {
    const conversations = createConversationsRouter();
    await fs.writeFile(path.join(root, 'early.txt'), '原始文件');
    const earlyId = turnId;
    const early = (await resolve('early.txt')).body.data;
    turnId = randomUUID();
    await getConversationStore().appendMessages(id, [{ id: turnId, role: 'user', content: '后续操作' }]);
    await beginWorkspace(id, turnId, root, [], true);
    const later = (await resolve('early.txt')).body.data;
    const rewind = (toMessageId: string) =>
        conversations.request(`/api/conversations/${id}/rewind`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ toMessageId })
        });
    expect((await rewind('missing')).status).toBe(404);
    expect((await content(later)).status).toBe(200);
    expect((await rewind(turnId)).status).toBe(200);
    expect((await readWorkspace(id)).turns.map((turn) => turn.summary.turnId)).toEqual([earlyId]);
    expect((await content(later)).status).toBe(410);
    expect(await (await content(early)).text()).toBe('原始文件');
});

it('删除后迟到的工具回调不能重建会话目录', async () => {
    expect((await createConversationsRouter().request(`/api/conversations/${id}`, { method: 'DELETE' })).status).toBe(
        200
    );
    const update = vi.fn();
    await updateWorkspace(id, turnId, update);
    expect(update).not.toHaveBeenCalled();
    await expect(fs.stat(path.join(paths.sessionsDir(), id))).rejects.toMatchObject({ code: 'ENOENT' });
});

it.each(['docx', 'xlsx'])('识别 Office 格式 %s 并拒绝伪装文件、超限内容', async (ext) => {
    const name = 'office.' + ext;
    const target = path.join(root, name);
    await fs.writeFile(target, 'not an Office document');
    const file = (await resolve(name)).body.data;
    expect(file.preview).toBe(ext);
    expect(file.limit).toBe(20 * 1024 ** 2);
    expect((await content(file)).status).toBe(415);
    await fs.truncate(target, file.limit + 1);
    const large = (await resolve(name)).body.data;
    expect(large.tooLarge).toBe(true);
    expect((await content(large)).status).toBe(413);
});

it.each([
    ['.html', '.txt'],
    ['.txt', '.html'],
    ['.html', '.svg']
])('预览别名 %s 时使用真实文件后缀 %s', async (alias, ext) => {
    const file = path.join(root, 'source' + ext);
    await fs.writeFile(file, '<b>test</b>');
    await fs.symlink(file, path.join(root, 'alias' + alias));
    const { body } = await resolve('alias' + alias);
    expect(body.data.textExtension).toBe(ext);
    expect(body.data.name).toBe('alias' + alias);
    expect(JSON.stringify(body.data)).not.toContain(file);
});

it('HTML 只以普通文本送达隔离预览器', async () => {
    await fs.writeFile(path.join(root, 'report.html'), '<b>safe</b>');
    const file = (await resolve('report.html')).body.data;
    expect(file.preview).toBe('text');
    expect(file.mediaType).toBe('text/plain');
    expect((await content(file)).headers.get('content-type')).toContain('text/plain');
});
