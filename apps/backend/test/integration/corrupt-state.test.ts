import fs from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { resetCorruptProfiles, resetCorruptRuns, profiles, listRuns } from '@/modules/delegation';
import { GoalService } from '@/modules/goal';
it.each([false, true])('目标损坏备份后正常启动，混合记录 %s', async (mixed) => {
    const dir = paths.sessionsDir();
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, '.goal-checkpoints.json');
    const original = mixed
        ? JSON.stringify([
              {
                  executionId: 'a3a65981-c698-48b4-ae4f-75fe17520c71',
                  revision: 1,
                  createdAt: 1,
                  rounds: [],
                  sessionId: 'good',
                  goal: 'old',
                  roundsStarted: 1,
                  maxRounds: 3
              },
              { sessionId: 'incomplete', goal: 'incomplete', roundsStarted: 0, maxRounds: 3 },
              null
          ])
        : '{';
    await fs.writeFile(file, original);
    const service = new GoalService(
        {
            onIdle: () => () => {},
            onTurnEnd: () => () => {},
            isBusy: () => false,
            emit: () => {},
            deliver: () => 'started'
        },
        true
    );
    try {
        await service.start();
        expect(service.get('incomplete')).toBeNull();
        if (mixed) expect(service.get('good')).toMatchObject({ goal: 'old' });
        service.arm('new', 'test', 3);
        expect(await service.readyForRound('new', service.get('new')!.executionId!)).toBe(true);
        const backups = (await fs.readdir(dir)).filter((n) => n.startsWith('.goal-checkpoints.json.corrupt-'));
        expect(await Promise.all(backups.map((n) => fs.readFile(path.join(dir, n), 'utf8')))).toContain(original);
    } finally {
        await service.dispose();
    }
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

it.each(['history', 'latest', 'workers'])('委派 %s 损坏行允许显式隔离', async (key) => {
    const dir = path.join(paths.sessionsDir(), '.delegation');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'runs.json');
    await fs.writeFile(file, JSON.stringify({ history: [], latest: [], [key]: [null] }));
    await expect(listRuns()).rejects.toThrow(SyntaxError);
    expect(await resetCorruptRuns()).toBe(true);
    expect(await listRuns()).toEqual([]);
});
