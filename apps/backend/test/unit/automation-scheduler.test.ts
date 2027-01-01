import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    automationEvents,
    createAutomationStore,
    createScheduler,
    flushAutomationAudit,
    type AutomationDispatchDeps,
    type AutomationStore
} from '@/modules/automation';

let dir: string;
let store: AutomationStore;
let scheduler: ReturnType<typeof createScheduler> | undefined;

beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'automation-scheduler-'));
    store = createAutomationStore(path.join(dir, 'index.json'));
});

afterEach(async () => {
    await scheduler?.dispose();
    scheduler = undefined;
    await fs.rm(dir, { recursive: true, force: true });
});

/** 等一个 settle 事件（带超时，避免调度器 bug 把测试挂死）。 */
function waitSettle(automationId: string, timeoutMs = 2000): Promise<{ outcome: string; conversationId?: string }> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            unsubscribe();
            reject(new Error('等待 settle 超时'));
        }, timeoutMs);
        const unsubscribe = automationEvents.subscribe((event) => {
            if (event.type === 'settle' && event.automationId === automationId) {
                clearTimeout(timer);
                unsubscribe();
                resolve({ outcome: event.outcome, conversationId: event.conversationId });
            }
        });
    });
}

function deps(result: Awaited<ReturnType<AutomationDispatchDeps['runAgent']>> = { text: 'ok', steps: 2 }) {
    const runAgent = vi.fn(async () => result);
    const appendMessages = vi.fn(async () => ({}));
    return {
        runAgent,
        appendMessages,
        deps: {
            runAgent,
            conversations: { appendMessages }
        } as unknown as AutomationDispatchDeps
    } as const;
}

describe('AutomationScheduler', () => {
    it('到点认领 → 派发 → 结算成功（一次性任务 completed）', async () => {
        const fake = deps();
        const record = await store.create({
            title: '马上跑',
            prompt: '执行',
            schedule: { kind: 'after', afterSeconds: 1 }
        });
        await store.requestRunNow(record.id);

        scheduler = createScheduler(store, fake.deps);
        await scheduler.start();
        const settled = await waitSettle(record.id);

        expect(settled.outcome).toBe('succeeded');
        expect(fake.runAgent).toHaveBeenCalledOnce();
        const after = await store.get(record.id);
        expect(after?.lifecycleStatus).toBe('completed');
        expect(after?.lastRunAt).toBeTypeOf('number');

        // 审计写入是异步队列：flush 确认不会阻塞/抛错（落盘位置由测试沙箱 HOME 决定）。
        await expect(flushAutomationAudit()).resolves.toBeUndefined();
    });

    it('执行失败会写 lastError 并安排退避重试', async () => {
        const fake = deps();
        // dispatch 内部捕获异常并转 failed；让 runAgent 抛错模拟失败。
        fake.runAgent.mockRejectedValueOnce(new Error('模型不可用'));
        const record = await store.create({
            title: '会失败',
            prompt: '执行',
            schedule: { kind: 'every', everySeconds: 60 }
        });
        await store.requestRunNow(record.id);

        scheduler = createScheduler(store, fake.deps);
        await scheduler.start();
        const settled = await waitSettle(record.id);

        expect(settled.outcome).toBe('failed');
        const after = await store.get(record.id);
        expect(after?.lastError).toContain('模型不可用');
        expect(after?.retryAt).toBeGreaterThan(Date.now());
        expect(after?.lifecycleStatus).toBe('active');
    });

    it('启动时跳过已错过窗口的一次性任务（misfire）', async () => {
        // 构造一个 10 分钟前就该跑的一次性任务：直接改文件比等真实时间可靠。
        const record = await store.create({
            title: '过期',
            prompt: '执行',
            schedule: { kind: 'at', at: Date.now() + 60_000 }
        });
        await store.requestRunNow(record.id);
        // requestRunNow 把时间拉到 now；手工再把它推到 10 分钟前。
        const file = path.join(dir, 'index.json');
        const data = JSON.parse(await fs.readFile(file, 'utf8')) as {
            automations: Array<{ id: string; nextRunAt: number }>;
        };
        const target = data.automations.find((a) => a.id === record.id);
        if (!target) throw new Error('任务未落盘');
        target.nextRunAt = Date.now() - 10 * 60_000;
        await fs.writeFile(file, JSON.stringify(data), 'utf8');

        const fresh = createAutomationStore(file);
        const fake = deps();
        scheduler = createScheduler(fresh, fake.deps);
        await scheduler.start();

        await vi.waitFor(async () => {
            const after = await fresh.get(record.id);
            expect(after?.lifecycleStatus).toBe('completed');
        });
        expect(fake.runAgent).not.toHaveBeenCalled();
        const runs = await fresh.listRuns(record.id);
        expect(runs[0].outcome).toBe('stopped');
    });
});

it('旧唤醒查询比新设置晚到时不能安装第二个定时器，停止后不再唤醒', async () => {
    vi.useFakeTimers();
    try {
        const read = vi.spyOn(store, 'earliestWake').mockResolvedValue(undefined);
        scheduler = createScheduler(store, deps().deps);
        await scheduler.start();
        let release!: (value: number) => void;
        read.mockReturnValueOnce(
            new Promise((resolve) => {
                release = resolve;
            })
        ).mockResolvedValueOnce(Date.now() + 5000);
        scheduler.requestReschedule();
        scheduler.requestReschedule();
        release(Date.now() + 50);
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(1);
        await scheduler.dispose();
        expect(vi.getTimerCount()).toBe(0);
    } finally {
        vi.useRealTimers();
    }
});

it('认领写盘期间退出不派发任务，退出后可重新调度', async () => {
    const fake = deps();
    const record = await store.create({
        title: '退出边界',
        prompt: 'p',
        schedule: { kind: 'after', afterSeconds: 90 }
    });
    await store.requestRunNow(record.id);
    const claim = store.claim.bind(store);
    let resume!: () => void;
    const gate = new Promise<void>((done) => {
        resume = done;
    });
    let notify!: () => void;
    const claimed = new Promise<void>((done) => {
        notify = done;
    });
    vi.spyOn(store, 'claim').mockImplementationOnce(async (...args) => {
        const result = await claim(...args);
        notify();
        await gate;
        return result;
    });
    scheduler = createScheduler(store, fake.deps);
    await scheduler.start();
    await claimed;
    const close = scheduler.dispose();
    resume();
    await close;
    expect((await store.get(record.id))?.dispatchStatus).toBe('idle');
    expect(await store.findDue(Date.now())).toHaveLength(1);
    expect(fake.runAgent).not.toHaveBeenCalled();
});

it('认领广播异常仍执行并恢复空闲', async () => {
    const fake = deps();
    const record = await store.create({ title: 'x', prompt: 'p', schedule: { kind: 'after', afterSeconds: 60 } });
    await store.requestRunNow(record.id);
    const spy = vi.spyOn(automationEvents, 'emit').mockImplementationOnce(() => {
        throw Error('emit');
    });
    try {
        scheduler = createScheduler(store, fake.deps);
        await scheduler.start();
        await waitSettle(record.id);
        expect(fake.runAgent).toHaveBeenCalledOnce();
        expect((await store.get(record.id))?.dispatchStatus).toBe('idle');
    } finally {
        spy.mockRestore();
    }
});
it('markRunning 尚未完成时关闭会等待并释放认领', async () => {
    const fake = deps();
    const record = await store.create({ title: '例', prompt: 'p', schedule: { kind: 'after', afterSeconds: 60 } });
    await store.requestRunNow(record.id);
    const mark = store.markRunning.bind(store);
    let release!: (v: void) => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const spy = vi.spyOn(store, 'markRunning').mockImplementation(async (...args) => {
        await gate;
        return mark(...args);
    });
    scheduler = createScheduler(store, fake.deps);
    await scheduler.start();
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    const closing = scheduler.dispose();
    release();
    await closing;
    expect(fake.runAgent).not.toHaveBeenCalled();
    expect((await store.get(record.id))?.dispatchStatus).toBe('idle');
});

it('首次读取唤醒时间失败后仍能调度', async () => {
    const fake = deps();
    const record = await store.create({ title: 'retry', prompt: 'run', schedule: { kind: 'after', afterSeconds: 1 } });
    await store.requestRunNow(record.id);
    vi.spyOn(store, 'earliestWake').mockRejectedValueOnce(Error('transient'));
    scheduler = createScheduler(store, fake.deps);
    const settled = waitSettle(record.id, 3000);
    await scheduler.start();
    expect((await settled).outcome).toBe('succeeded');
});

it('损坏清单不循环读取，收到变更后可重新调度', async () => {
    vi.useFakeTimers();
    try {
        const wake = vi.spyOn(store, 'earliestWake').mockRejectedValue(new SyntaxError('corrupt'));
        scheduler = createScheduler(store, deps().deps);
        await scheduler.start();
        await vi.advanceTimersByTimeAsync(300000);
        expect(wake).toHaveBeenCalledOnce();
        wake.mockResolvedValue(undefined);
        scheduler.requestReschedule();
        await vi.advanceTimersByTimeAsync(1);
        expect(wake).toHaveBeenCalledTimes(2);
    } finally {
        vi.useRealTimers();
    }
});

it.each([
    ['both', true, 'both', 1],
    ['system', true, 'system', 0],
    ['system', false, 'fallback', 1],
    ['chat', false, 'chat', 1]
] as const)('无模型固定提醒 %s，系统回执 %s 后按实际渠道结算', async (reminder, shown, delivery, count) => {
    const fake = deps();
    const notify = vi.fn(async () => shown);
    const r = await store.create({
        title: '喝水',
        prompt: '喝杯水吧',
        reminder,
        schedule: { kind: 'after', afterSeconds: 30 }
    });
    await store.requestRunNow(r.id);
    scheduler = createScheduler(store, { ...fake.deps, notify });
    await scheduler.start();
    const settled = await waitSettle(r.id);
    expect(fake.runAgent).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledTimes(reminder === 'chat' ? 0 : 1);
    if (reminder !== 'chat') expect(notify).toHaveBeenCalledWith({ title: '喝水', body: '喝杯水吧' });
    expect(fake.appendMessages).toHaveBeenCalledTimes(count);
    expect(settled.outcome).toBe(delivery === 'fallback' ? 'failed' : 'succeeded');
    const saved = await store.get(r.id);
    expect(saved?.recentRuns[0].delivery).toBe(delivery);
    expect(saved?.retryAt).toBeUndefined();
});
it.each(['restart', 'rename'])('中断或改名不重新派发已运行的一次性任务 %s', async (mode) => {
    const record = await store.create({
        title: 'title',
        prompt: 'send',
        schedule: { kind: 'at', at: Date.now() - 500 }
    });
    const id = record.id;
    const runId = id + ':' + record.nextRunAt;
    await store.claim(id, runId, record.nextRunAt!);
    expect(await store.markRunning(id, runId)).toBe(true);
    const fake = deps();
    if (mode === 'rename') {
        await store.settle(id, runId, { outcome: 'succeeded' });
        const { AutomationService } = await import('@/modules/automation/service');
        await new AutomationService(store).update(id, { title: 'rename' });
        await store.setEnabled(id, true);
    } else {
        store = createAutomationStore(path.join(dir, 'index.json'));
    }
    scheduler = createScheduler(store, fake.deps);
    await scheduler.start();
    expect(await store.findDue(Date.now())).toEqual([]);
    expect(await store.earliestWake()).toBeUndefined();
    expect(await store.listRuns(id)).toMatchObject([{ runId, outcome: mode === 'rename' ? 'succeeded' : 'stopped' }]);
    expect(fake.runAgent).not.toHaveBeenCalled();
});
