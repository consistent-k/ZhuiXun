import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    createAutomationStore,
    toView,
    type AutomationRecord,
    type AutomationSettleInput,
    type AutomationStore
} from '@/modules/automation';

import { createTempData, type TempData } from '../helpers/temp-data';

let temp: TempData;
let file: string;
let store: AutomationStore;
const every = (everySeconds = 60) => ({ kind: 'every' as const, everySeconds });

beforeEach(async () => {
    temp = await createTempData();
    file = path.join(temp.root, 'automations.json');
    store = createAutomationStore(file);
});
afterEach(async () => temp.cleanup());

describe('automation repository ownership', () => {
    it.each([
        'create',
        'list',
        'get',
        'update',
        'setEnabled',
        'findDue',
        'claim',
        'settle',
        'skipMisfire',
        'requestRunNow'
    ] as const)('returns an isolated record from %s', async (operation) => {
        let record = await store.create({ title: 'original', prompt: 'prompt', schedule: every() });
        await store.claim(record.id, 'seed', record.nextRunAt!);
        await store.settle(record.id, 'seed', { outcome: 'succeeded' });
        let snapshot: AutomationRecord | null | undefined;
        switch (operation) {
            case 'create':
                record = await store.create({ title: 'new', prompt: 'prompt', schedule: every() });
                snapshot = record;
                break;
            case 'list':
                snapshot = (await store.list())[0];
                break;
            case 'get':
                snapshot = await store.get(record.id);
                break;
            case 'update':
                snapshot = await store.update(record.id, { title: 'edited' });
                break;
            case 'setEnabled':
                snapshot = await store.setEnabled(record.id, false);
                break;
            case 'findDue':
                snapshot = (await store.findDue(Number.MAX_SAFE_INTEGER))[0];
                break;
            case 'claim':
                snapshot = await store.claim(record.id, 'next', (await store.get(record.id))!.nextRunAt!);
                break;
            case 'settle':
                snapshot = await store.settle(record.id, 'seed', { outcome: 'succeeded' });
                break;
            case 'skipMisfire':
                snapshot = await store.skipMisfire(record.id);
                break;
            case 'requestRunNow':
                snapshot = await store.requestRunNow(record.id);
                break;
        }
        if (!snapshot || snapshot.schedule.kind !== 'every') throw new Error('expected interval record');
        const expected = await createAutomationStore(file).get(record.id);
        if (!expected) throw new Error('expected persisted record');
        snapshot.schedule.everySeconds = 999;
        if (snapshot.recentRuns[0]) snapshot.recentRuns[0].error = 'external mutation';
        snapshot.recentRuns.push({ runId: 'external', scheduledAt: 0, outcome: 'stopped' });
        expect(await store.get(record.id)).toEqual(expected);
        // 再次合法写入不能把外部快照变更带入持久化状态。
        await store.update(record.id, { title: 'saved' });
        expect(await createAutomationStore(file).get(record.id)).toMatchObject({
            title: 'saved',
            schedule: expected.schedule,
            recentRuns: expected.recentRuns
        });
    });

    it.each(['create', 'update'] as const)('owns the %s input before enqueueing work', async (operation) => {
        const schedule = every();
        const original = await store.create({ title: 'original', prompt: 'prompt', schedule: every() });
        const pending =
            operation === 'create'
                ? store.create({ title: 'input', prompt: 'prompt', schedule })
                : store.update(original.id, { schedule });
        schedule.everySeconds = 999;
        const result = await pending;
        expect(result.schedule).toEqual(every());
        schedule.everySeconds = 1000;
        expect((await store.get(result.id))?.schedule).toEqual(every());
        expect((await createAutomationStore(file).get(result.id))?.schedule).toEqual(every());
    });

    it('captures a settlement before the caller can change its outcome', async () => {
        const record = await store.create({ title: 'settle', prompt: 'prompt', schedule: every() });
        await store.claim(record.id, 'run', record.nextRunAt!);
        const result: AutomationSettleInput = { outcome: 'succeeded', steps: 3 };
        const pending = store.settle(record.id, 'run', result);
        result.outcome = 'failed';
        result.error = 'external mutation';
        result.steps = 999;
        const settled = await pending;
        expect(settled).toMatchObject({
            dispatchAttempts: 0,
            recentRuns: [{ runId: 'run', outcome: 'succeeded', steps: 3 }]
        });
        expect((await createAutomationStore(file).get(record.id))?.recentRuns).toMatchObject([
            { outcome: 'succeeded', steps: 3 }
        ]);
    });

    it('does not share the domain schedule with a projected HTTP view', async () => {
        const record = await store.create({ title: 'view', prompt: 'prompt', schedule: every() });
        const view = toView(record);
        if (view.schedule.kind !== 'every') throw new Error('expected interval view');
        view.schedule.everySeconds = 999;
        expect(record.schedule).toEqual(every());
    });
});
