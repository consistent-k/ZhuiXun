import fs from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { resetCorruptProfiles, resetCorruptRuns, profiles, listRuns } from '@/modules/delegation';
import { GoalCheckpoints } from '@/modules/goal/checkpoints';
it('目标恢复失败后拒绝覆盖', async () => {
    const file = path.join(paths.sessionsDir(), '.goal-checkpoints.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '{');
    const store = new GoalCheckpoints();
    expect(await store.load(50)).toEqual([]);
    store.save([]);
    expect(await store.flush()).toBe(false);
    expect(await fs.readFile(file, 'utf8')).toBe('{');
});
it('显式重置损坏委派文件会保留备份并恢复可读性', async () => {
    const root = path.join(paths.sessionsDir(), '.delegation');
    await fs.mkdir(root, { recursive: true });
    for (const [name, reset, read] of [
        ['profiles', resetCorruptProfiles, profiles],
        ['runs', resetCorruptRuns, listRuns]
    ] as const) {
        const file = path.join(root, name + '.json');
        await fs.writeFile(file, '{');
        await expect(read()).rejects.toThrow();
        expect(await reset()).toBe(true);
        const backup = (await fs.readdir(root)).find((n) => n.startsWith(name + '.json.corrupt-'))!;
        expect(await fs.readFile(path.join(root, backup), 'utf8')).toBe('{');
        await expect(read()).resolves.toBeInstanceOf(Array);
        expect(await reset()).toBe(false);
    }
});
