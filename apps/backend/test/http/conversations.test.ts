import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

import type { ApiResponse, ConversationMeta, ConversationOrigin } from '@zhuixun/shared';
import { expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { createConversationsRouter } from '@/http/routes/conversations';
import { getConversationStore } from '@/modules/conversations';

const router = createConversationsRouter();

async function request<T>(path = '', method = 'GET', body?: unknown): Promise<T> {
    const response = await router.request(`/api/conversations${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    expect(response.status).toBe(200);
    const result = (await response.json()) as ApiResponse<T>;
    expect(result.code).toBe(0);
    return result.data!;
}

it('publishes the same channel metadata for rename, move and list while preserving the title lock', async () => {
    const id = randomUUID();
    const origin: ConversationOrigin = {
        kind: 'channel',
        channelId: 'test-channel',
        channelName: 'Example',
        imUserId: 'synthetic-user'
    };
    const messages = [{ id: 'm1', role: 'user' as const, content: 'Example' }];
    await getConversationStore().upsert(id, { title: 'Initial', origin, messages, createdAt: 123 });

    const renamed = await request<ConversationMeta>(`/${id}/title`, 'PATCH', { title: 'Renamed' });
    const expected = { id, title: 'Renamed', titleAuto: true, origin, createdAt: 123, updatedAt: expect.any(Number) };
    expect(renamed).toEqual(expected);

    const moved = await request<ConversationMeta>(`/${id}/project`, 'PATCH', { projectId: 'project' });
    expect(moved).toEqual({ ...expected, projectId: 'project' });
    expect(await request<ConversationMeta[]>('?projectId=project')).toContainEqual(moved);

    const saved = await request<ConversationMeta>(`/${id}`, 'PUT', {
        title: 'Stale title',
        createdAt: moved.createdAt,
        projectId: 'project',
        messages
    });
    expect(saved).toEqual({ ...expected, projectId: 'project' });
    expect(await request(`/${id}`)).toMatchObject({ ...saved, version: 1, messages });
});

it('assigns a creation time on the first PUT and preserves it on later PUTs without createdAt', async () => {
    const path = `/${randomUUID()}`;
    const before = Date.now();
    const created = await request<ConversationMeta>(path, 'PUT', { title: 'Initial', messages: [] });
    expect(created.createdAt).toBeGreaterThanOrEqual(before);
    expect(created.createdAt).toBeLessThanOrEqual(Date.now());

    const original = 123;
    await request<ConversationMeta>(path, 'PUT', { title: 'Initial', createdAt: original, messages: [] });
    const updated = await request<ConversationMeta>(path, 'PUT', { title: 'Edited', messages: [] });
    expect(updated).toMatchObject({ title: 'Edited', createdAt: original });
    expect(await request(path)).toMatchObject({ createdAt: original });
});

it('任务清单恢复入口仅隔离损坏数据', async () => {
    const id = randomUUID();
    await fs.mkdir(paths.tasksDir(), { recursive: true });
    await fs.writeFile(paths.tasksFile(id), '{broken');
    const endpoint = '/' + id + '/tasks/reset-corrupt';
    expect(await request(endpoint, 'POST')).toBe(true);
    expect(await request(endpoint, 'POST')).toBe(false);
});
