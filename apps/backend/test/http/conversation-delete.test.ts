import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

import { expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { createConversationsRouter } from '@/http/routes/conversations';
import { getResumableStreamStore, sessionRuntime } from '@/modules/chat';
import { type ConversationExport, getConversationStore } from '@/modules/conversations';

const router = createConversationsRouter();
const store = getConversationStore();
const remove = (id?: string) => router.request('/api/conversations' + (id ? '/' + id : ''), { method: 'DELETE' });

it.each(['single', 'all'])('生成中拒绝删除，结束后清除待投递消息，迟到结果不重建会话 %s', async (mode) => {
    const id = randomUUID();
    const target = mode === 'single' ? id : undefined;
    await store.appendMessages(id, [{ id: 'task', role: 'user', content: '计划消息' }]);
    const streams = getResumableStreamStore();
    await fs.mkdir(paths.streamsDir(), { recursive: true });
    await fs.writeFile(paths.streamFile(id), JSON.stringify({ f: '旧回复' }));
    sessionRuntime.beginTurn(id, 'user');
    try {
        expect((await remove(target)).status).toBe(409);
        expect(await store.get(id)).not.toBeNull();
        expect(await new Response(streams.reconnect(id)).text()).toBe('旧回复');
    } finally {
        sessionRuntime.endTurn(id, 'user', 'completed');
    }
    sessionRuntime.deliver(id, '完成', 'job');
    expect(sessionRuntime.inboxSizeOf(id)).toBe(1);
    expect((await remove(target)).status).toBe(200);
    expect(sessionRuntime.inboxSizeOf(id)).toBe(0);
    expect(streams.reconnect(id)).toBeNull();
    await expect(fs.stat(paths.streamFile(id))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(
        store.appendMessages(id, [{ id: 'late', role: 'assistant', content: '结果' }], { replyToUserId: 'task' })
    ).rejects.toThrow('任务所属消息已不存在');
    await expect(
        store.appendMessages(id, [{ id: 'queued', role: 'user', content: '排队任务' }], { requireExisting: true })
    ).rejects.toThrow('任务所属会话已不存在');
    expect(await store.get(id)).toBeNull();
    expect(sessionRuntime.isBusy(id)).toBe(false);
});
it.each(['single', 'all'])('删除期间阻止写入和新轮次，失败后恢复 %s', async (mode) => {
    const id = randomUUID();
    const target = mode === 'single' ? id : undefined;
    const attempt = sessionRuntime.removeIdle(target, async () => {
        expect(sessionRuntime.reserveIdle(id)).toBeUndefined();
        expect((await remove(id)).status).toBe(409);
        expect((await remove()).status).toBe(409);
        const write = await router.request('/api/conversations/' + id, {
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ title: '旧会话', messages: [] })
        });
        expect(write.status).toBe(409);
        throw new Error('fixture failure');
    });
    await expect(attempt).rejects.toThrow('fixture failure');
    expect(sessionRuntime.isBusy(id)).toBe(false);
});
it('删除单会话不打断另一个会话', async () => {
    const other = randomUUID();
    const release = sessionRuntime.reserveIdle(other)!;
    try {
        expect((await remove(randomUUID())).status).toBe(200);
        expect((await remove()).status).toBe(409);
        expect(sessionRuntime.isBusy(other)).toBe(true);
    } finally {
        release();
    }
});

it.each(['single', 'all'])('回放清理失败保留历史，排除故障后可以重试 %s', async (mode) => {
    const id = randomUUID();
    const target = mode === 'single' ? id : undefined;
    const ids = target ? [id] : [randomUUID(), id];
    for (const key of ids) await store.appendMessages(key, [{ id: 'task', role: 'user', content: '保留' }]);
    await fs.mkdir(paths.streamFile(id), { recursive: true });
    try {
        const response = await remove(target);
        expect(response.status).toBe(409);
        expect(await response.text()).toContain('无法清理会话回放');
        for (const key of ids) expect((await store.get(key))?.messages).toHaveLength(1);
    } finally {
        await fs.rmdir(paths.streamFile(id));
    }
    expect((await remove(target)).status).toBe(200);
    for (const key of ids) expect(await store.get(key)).toBeNull();
});

it('直接下载的会话 JSON 可导回，统计信息与普通导出一致', async () => {
    const id = randomUUID();
    await store.appendMessages(id, [{ id: 'm', role: 'user', content: '原文' }]);
    const response = await router.request('/api/conversations/export?download=1');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Access-Control-Expose-Headers')).toContain('X-Conversation-Count');
    const backup = (await response.json()) as ConversationExport;
    expect(response.headers.get('X-Conversation-Count')).toBe(String(backup.conversations.length));
    expect(response.headers.get('X-Conversation-Skipped')).toBe(String(backup.skipped));
    const normal = (await (await router.request('/api/conversations/export')).json()) as { data: ConversationExport };
    expect(backup.conversations).toEqual(normal.data.conversations);
    const { remapped } = await store.importMany(backup.conversations);
    expect((await store.get(remapped[id]))?.messages[0].content).toBe('原文');
});
