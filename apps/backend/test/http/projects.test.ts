import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ApiResponse, ProjectDetail, ProjectMeta, ProjectUpsertInput } from '@zhuixun/shared';
import { Hono } from 'hono';
import { expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { createProjectsRouter } from '@/http/routes/projects';
import { getResumableStreamStore, sessionRuntime } from '@/modules/chat';
import { getConversationStore } from '@/modules/conversations';

const app = new Hono().route('/', createProjectsRouter());

async function request<T>(path = '', method = 'GET', body?: unknown): Promise<T> {
    const response = await app.request(`/api/projects${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    expect(response.status).toBe(200);
    const result = (await response.json()) as ApiResponse<T>;
    expect(result.code).toBe(0);
    return result.data!;
}

it('preserves project metadata, detail and legacy write compatibility across the HTTP boundary', async () => {
    const root = os.tmpdir();
    const input: ProjectUpsertInput = { name: 'Example', instructions: 'Keep the details' };
    const created = await request<ProjectMeta>('', 'POST', { ...input, roots: [root], createdAt: 123 });
    const meta = {
        id: expect.any(String),
        name: 'Example',
        roots: [{ path: root, primary: true }],
        createdAt: 123,
        updatedAt: expect.any(Number)
    };
    expect(created).toEqual(meta);
    expect(await request<ProjectMeta[]>()).toContainEqual(created);
    expect(await request<ProjectDetail>(`/${created.id}`)).toEqual({
        ...meta,
        version: 1,
        instructions: input.instructions
    });

    const update: ProjectUpsertInput = { name: 'Updated', roots: [] };
    const updated = await request<ProjectMeta>(`/${created.id}`, 'PUT', update);
    expect(updated).toEqual({ ...meta, id: created.id, name: 'Updated', roots: [] });
    expect(await request<ProjectDetail>(`/${created.id}`)).toEqual({
        id: created.id,
        name: 'Updated',
        roots: [],
        createdAt: 123,
        updatedAt: updated.updatedAt,
        version: 1,
        instructions: input.instructions
    });
});

it('projects only declared detail fields from the stored record', async () => {
    const created = await request<ProjectMeta>('', 'POST', { name: 'Detail', skillPreset: ['example'] });
    const file = path.join(paths.projectsDir(), created.id, 'project.json');
    const stored = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...stored, internalNote: 'storage-only' }));

    expect(await request<ProjectDetail>(`/${created.id}`)).toEqual({
        ...created,
        version: stored.version,
        skillPreset: ['example']
    });
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toHaveProperty('internalNote', 'storage-only');
});

it.each(['', '?hard=1', '?hard=1&cascade=1'])('仅级联删除清理关联会话的回放 %s', async (query) => {
    const project = await request<ProjectMeta>('', 'POST', { name: '回放测试' });
    const id = project.id;
    const store = getConversationStore();
    await store.upsert(id, {
        title: '项目会话',
        projectId: id,
        createdAt: Date.now(),
        messages: [{ id: 'm', role: 'user', content: '问题' }]
    });
    const streams = getResumableStreamStore();
    await fs.mkdir(paths.streamsDir(), { recursive: true });
    await fs.writeFile(paths.streamFile(id), JSON.stringify({ f: '项目回复' }));
    const result = await request<{ movedSessions: string[] }>(`/${id}${query}`, 'DELETE');
    expect(result.movedSessions).toEqual([id]);
    if (query.includes('cascade')) {
        expect(streams.reconnect(id)).toBeNull();
        expect(await store.get(id)).toBeNull();
    } else {
        expect(await new Response(streams.reconnect(id)).text()).toBe('项目回复');
        expect((await store.get(id))?.projectId).toBeUndefined();
    }
});

it('级联删除遇到忙会话时整组保留，不阻塞无关项目', async () => {
    const project = await request<ProjectMeta>('', 'POST', { name: '并发删除' });
    const store = getConversationStore();
    const ids = ['first', 'busy'].map((key) => project.id + key);
    for (const id of ids)
        await store.upsert(id, {
            title: id,
            projectId: project.id,
            createdAt: Date.now(),
            messages: [{ id: 'm', role: 'user', content: '原文' }]
        });
    const url = '/api/projects/' + project.id + '?hard=1&cascade=1';
    sessionRuntime.beginTurn(ids[1], 'user');
    try {
        expect((await app.request(url, { method: 'DELETE' })).status).toBe(409);
        for (const id of ids) expect((await store.get(id))?.projectId).toBe(project.id);
        expect(sessionRuntime.isRemoving(ids[0])).toBe(false);
    } finally {
        sessionRuntime.endTurn(ids[1], 'user', 'completed');
    }
    await fs.mkdir(paths.streamFile(ids[1]), { recursive: true });
    try {
        expect((await app.request(url, { method: 'DELETE' })).status).toBe(409);
        for (const id of ids) expect((await store.get(id))?.projectId).toBe(project.id);
    } finally {
        await fs.rmdir(paths.streamFile(ids[1]));
    }
    sessionRuntime.beginTurn('unrelated', 'user');
    try {
        expect((await app.request(url, { method: 'DELETE' })).status).toBe(200);
        for (const id of ids) expect(await store.get(id)).toBeNull();
        expect(sessionRuntime.isBusy('unrelated')).toBe(true);
    } finally {
        sessionRuntime.endTurn('unrelated', 'user', 'completed');
    }
});

it.each(['', '?hard=1'])('移出项目时整组检查运行状态，重试保留历史和待投递结果 %s', async (query) => {
    const project = await request<ProjectMeta>('', 'POST', { name: '运行中' });
    const store = getConversationStore();
    const ids = ['idle', 'running'].map((suffix) => project.id + suffix);
    for (const id of ids) {
        await store.appendMessages(id, [{ id: 'm', role: 'user', content: '保留' }], { projectId: project.id });
    }
    const remove = () => app.request('/api/projects/' + project.id + query, { method: 'DELETE' });
    sessionRuntime.beginTurn(ids[1], 'user');
    try {
        expect((await remove()).status).toBe(409);
        expect((await request<ProjectMeta[]>()).some((item) => item.id === project.id)).toBe(true);
        for (const id of ids) expect((await store.get(id))?.projectId).toBe(project.id);
        expect(sessionRuntime.isBusy(ids[0])).toBe(false);
    } finally {
        sessionRuntime.endTurn(ids[1], 'user', 'completed');
    }
    sessionRuntime.deliver(ids[0], '任务完成', 'job');
    expect((await remove()).status).toBe(200);
    for (const id of ids) {
        const saved = await store.get(id);
        expect(saved?.projectId).toBeUndefined();
        expect(saved?.messages[0].content).toBe('保留');
        expect(sessionRuntime.isBusy(id)).toBe(false);
    }
    expect(sessionRuntime.inboxSizeOf(ids[0])).toBe(1);
});
it('项目名称和超限数组在落盘前被拒', async () => {
    for (const body of [{ name: 'n'.repeat(201) }, { name: 'x', roots: Array(65).fill('/tmp') }]) {
        const response = await app.request('/api/projects', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        });
        expect(response.status).toBe(400);
    }
});
