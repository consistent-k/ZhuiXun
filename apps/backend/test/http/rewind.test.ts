import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { createConversationsRouter } from '@/http/routes/conversations';
import { getResumableStreamStore, sessionRuntime } from '@/modules/chat';
import { getCheckpointStore, getConversationStore } from '@/modules/conversations';

it('回滚只触碰已验证的用户轮次，忙时拒绝，成功后清除关联审批且不能重复执行', async () => {
    const router = createConversationsRouter();
    const id = randomUUID();
    const store = getConversationStore();
    const files = getCheckpointStore();
    const rewind = (toMessageId: string) =>
        router.request(`/api/conversations/${id}/rewind`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ toMessageId })
        });
    await store.appendMessages(
        id,
        [
            { id: 'first', role: 'user', content: '阅读' },
            { id: 'reply', role: 'assistant', content: '确认' },
            { id: 'second', role: 'user', content: '编辑' }
        ],
        { approvalTurn: { turnId: 'second', mode: 'ask' } }
    );
    const file = path.join(paths.sessionsDir(), id, 'sample.txt');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '原文');
    await files.recorder(id, 'second').record(file);
    await fs.writeFile(file, '修改后');
    const streams = getResumableStreamStore();
    streams.record(
        id,
        new ReadableStream<string>({
            start(controller) {
                controller.enqueue('撤回前的内容');
                controller.close();
            }
        })
    );
    expect(await new Response(streams.reconnect(id)).text()).toBe('撤回前的内容');
    for (const turn of ['missing', 'reply']) {
        await files.recorder(id, turn).record(file);
        expect((await rewind(turn)).status).toBe(404);
    }
    sessionRuntime.beginTurn(id, 'job');
    try {
        expect((await rewind('second')).status).toBe(409);
    } finally {
        sessionRuntime.endTurn(id, 'job', 'completed');
    }
    expect(await fs.readFile(file, 'utf8')).toBe('修改后');
    expect(await new Response(streams.reconnect(id)).text()).toBe('撤回前的内容');
    await streams.forget(id);
    await fs.mkdir(paths.streamFile(id), { recursive: true });
    try {
        expect((await rewind('first')).status).toBe(409);
        expect(await fs.readFile(file, 'utf8')).toBe('修改后');
        expect((await store.get(id))?.messages).toHaveLength(3);
    } finally {
        await fs.rmdir(paths.streamFile(id));
    }
    const response = await rewind('first');
    expect(streams.reconnect(id)).toBeNull();
    await expect(fs.stat(paths.streamFile(id))).rejects.toMatchObject({ code: 'ENOENT' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { meta: { id }, files: { restored: [file] } } });
    expect(await fs.readFile(file, 'utf8')).toBe('原文');
    const saved = await store.get(id);
    expect(saved?.messages).toEqual([]);
    expect(saved?.approvalTurn).toBeUndefined();
    await fs.writeFile(file, '新内容');
    expect((await rewind('first')).status).toBe(404);
    expect(await fs.readFile(file, 'utf8')).toBe('新内容');
});
it('预览列出新建和还原项且不写入，追加轮次后拒绝旧确认', async () => {
    const router = createConversationsRouter(),
        id = randomUUID(),
        store = getConversationStore();
    await store.appendMessages(id, [{ role: 'user', id: 'one', content: '创建' }]);
    const dir = path.join(paths.sessionsDir(), id);
    await fs.mkdir(dir, { recursive: true });
    const a = path.join(dir, 'a.txt'),
        b = path.join(dir, 'b.txt');
    await fs.writeFile(a, '1');
    const recorder = getCheckpointStore().recorder(id, 'one');
    await recorder.record(a);
    await recorder.record(b);
    await fs.writeFile(a, '2');
    await fs.writeFile(b, '3');
    const post = (action: string, expectedTurns?: string[]) =>
        router.request('/api/conversations/' + id + '/' + action, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ toMessageId: 'one', expectedTurns })
        });
    const preview = await post('rewind-preview');
    expect(await preview.json()).toMatchObject({
        data: { turns: ['one'], files: { restored: [a], deleted: [b], skipped: [] } }
    });
    await store.appendMessages(id, [{ role: 'user', id: 'two', content: '修改' }]);
    expect((await post('rewind', ['one'])).status).toBe(409);
    expect(await fs.readFile(a, 'utf8')).toBe('2');
    expect(await fs.readFile(b, 'utf8')).toBe('3');
    expect((await post('rewind', ['one', 'two'])).status).toBe(200);
    expect(await fs.readFile(a, 'utf8')).toBe('1');
});
it('附属委派记录损坏不影响已经提交的回滚', async () => {
    const id = randomUUID(),
        store = getConversationStore();
    await store.appendMessages(id, [
        { id: 'first', role: 'user', content: '阅读' },
        { id: 'second', role: 'user', content: '修改' }
    ]);
    const file = path.join(paths.sessionsDir(), '.delegation', 'runs.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '{');
    try {
        const res = await createConversationsRouter().request('/api/conversations/' + id + '/rewind', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ toMessageId: 'second' })
        });
        expect(res.status).toBe(200);
        expect((await store.get(id))?.messages.map((m) => m.id)).toEqual(['first']);
    } finally {
        await fs.rm(file, { force: true });
    }
});
