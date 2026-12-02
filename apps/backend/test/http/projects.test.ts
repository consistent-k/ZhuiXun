import os from 'node:os';

import type { ApiResponse, ProjectMeta, ProjectUpsertInput } from '@zhuixun/shared';
import { Hono } from 'hono';
import { expect, it } from 'vitest';

import { createProjectsRouter } from '@/http/routes/projects';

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
    expect(await request(`/${created.id}`)).toEqual({ ...meta, version: 1, instructions: input.instructions });

    const update: ProjectUpsertInput = { name: 'Updated', roots: [] };
    const updated = await request<ProjectMeta>(`/${created.id}`, 'PUT', update);
    expect(updated).toEqual({ ...meta, id: created.id, name: 'Updated', roots: [] });
    expect(await request(`/${created.id}`)).toEqual({
        id: created.id,
        name: 'Updated',
        roots: [],
        createdAt: 123,
        updatedAt: updated.updatedAt,
        version: 1,
        instructions: input.instructions
    });
});
