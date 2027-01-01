import fs from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createAutomationStore } from '@/modules/automation';
import { createConversationStore } from '@/modules/conversations';
import { createProjectStore } from '@/modules/projects';

import { createTempData, type TempData } from '../helpers/temp-data';

let temp: TempData;

beforeEach(async () => {
    temp = await createTempData();
});

afterEach(async () => {
    vi.restoreAllMocks();
    await temp.cleanup();
});

const repositories = {
    automation: () => {
        const store = createAutomationStore(path.join(temp.root, 'automations.json'));
        return {
            list: () => store.list(),
            write: (name: string) =>
                store.create({ title: name, prompt: name, schedule: { kind: 'every', everySeconds: 60 } }),
            empty: { version: 1, seq: 0, automations: [] }
        };
    },
    conversation: () => {
        const store = createConversationStore(path.join(temp.root, 'sessions'));
        return {
            list: () => store.list(),
            write: (name: string) => store.upsert(name, { title: name, messages: [] }),
            empty: []
        };
    },
    project: () => {
        const store = createProjectStore(path.join(temp.root, 'projects'));
        return {
            list: () => store.list(),
            write: (name: string) => store.upsert(name, { name }),
            empty: []
        };
    }
};

// 会话和项目冷读改用 readdir，下方单独验证重建竞态。
it.each(Object.entries(repositories).filter(([name]) => name === 'automation'))(
    '%s ignores an old cold read after publishing a newer write',
    async (_name, open) => {
        const store = open();
        let release!: (raw: string) => void;
        const delayed = new Promise<string>((resolve) => {
            release = resolve;
        });
        vi.spyOn(fs, 'readFile').mockImplementationOnce(() => delayed);
        const loading = store.list();
        try {
            const first = await store.write('first');
            release(JSON.stringify(store.empty));
            expect((await loading).map((entry) => entry.id)).toEqual([first.id]);
            const second = await store.write('second');
            expect(second.id).not.toBe(first.id);
            expect((await open().list()).map((entry) => entry.id).sort()).toEqual([first.id, second.id].sort());
        } finally {
            release(JSON.stringify(store.empty));
            await loading;
        }
    }
);

it.each(['conversation', 'project'] as const)('%s ignores a late index rebuild after a write commits', async (name) => {
    const store = repositories[name]();
    let release!: (entries: never[]) => void;
    const delayed = new Promise<never[]>((resolve) => {
        release = resolve;
    });
    vi.spyOn(fs, 'readdir').mockImplementationOnce(() => delayed);
    const loading = store.list();
    try {
        await vi.waitFor(() => expect(fs.readdir).toHaveBeenCalledTimes(1));
        const first = await store.write('first');
        release([]);
        expect((await loading).map((entry) => entry.id)).toEqual([first.id]);
    } finally {
        release([]);
        await loading;
    }
});

it('项目正文提交后索引写入失败，当前和重启后的列表都应可见', async () => {
    const open = repositories.project;
    const store = open();
    await store.write('first');
    const rename = fs.rename;
    const spy = vi.spyOn(fs, 'rename').mockImplementation(async (a, b) => {
        if (String(b).endsWith('index.json')) throw Error('index failure');
        return rename(a, b);
    });
    try {
        await expect(store.write('second')).resolves.toMatchObject({ id: 'second' });
    } finally {
        spy.mockRestore();
    }
    for (const s of [open(), store]) expect((await s.list()).map((row) => row.id).sort()).toEqual(['first', 'second']);
});

it('硬删除已提交时旧索引不能复活项目', async () => {
    const open = () => createProjectStore(path.join(temp.root, 'projects'));
    const store = open();
    await store.upsert('first', { name: 'first' });
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(Error('index failure'));
    await store.hardDelete('first');
    for (const view of [store, open()]) await expect(view.list()).resolves.toEqual([]);
});
