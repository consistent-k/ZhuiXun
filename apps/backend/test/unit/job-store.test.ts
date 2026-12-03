import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createJobStore } from '@/modules/jobs';

let dir: string;
let file: string;

beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'job-store-'));
    file = path.join(dir, 'index.json');
});

afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(dir, { recursive: true, force: true });
});

it('does not publish a late cold read over a completed write', async () => {
    const store = createJobStore(file);
    let release!: (data: string) => void;
    const stale = new Promise<string>((resolve) => {
        release = resolve;
    });
    vi.spyOn(fs, 'readFile').mockImplementationOnce(() => stale);
    const loading = store.list();
    try {
        const first = await store.create({ prompt: 'First' });
        expect(first.id).toBe('1');
        release(JSON.stringify({ version: 1, seq: 0, jobs: [] }));
        expect(await loading).toEqual([first]);
        const second = await store.create({ prompt: 'Second' });
        expect(second.id).toBe('2');
        expect((await createJobStore(file).list()).map((job) => job.id).sort()).toEqual(['1', '2']);
    } finally {
        release(JSON.stringify({ version: 1, seq: 0, jobs: [] }));
        await loading;
    }
});

it('captures create inputs before queueing writes', async () => {
    const store = createJobStore(file);
    const input = { prompt: ' Original ', title: ' Original title ', ownerSessionId: 'owner' };
    const queued = store.create(input);
    Object.assign(input, { prompt: 'changed', title: 'changed', ownerSessionId: 'different' });
    const job = await queued;
    expect(job).toMatchObject({ prompt: 'Original', title: 'Original title', ownerSessionId: 'owner' });
});

it('captures settlement inputs before queueing writes', async () => {
    const store = createJobStore(file);
    const job = await store.create({ prompt: 'Original' });
    const patch = { status: 'succeeded' as const, result: 'original result', steps: 2 };
    const settled = store.settle(job.id, patch);
    Object.assign(patch, { status: 'failed', result: 'changed', steps: 42 });
    expect(await settled).toMatchObject({ status: 'succeeded', result: 'original result', steps: 2 });
    expect(await createJobStore(file).get(job.id)).toMatchObject({ status: 'succeeded', result: 'original result' });
});
