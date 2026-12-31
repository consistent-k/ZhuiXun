import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { AutomationSchedule } from '@zhuixun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AutomationStore } from '@/modules/automation';
import { AUTOMATION_CREATE_LIMIT, createAutomationStore, MISFIRE_GRACE_MS } from '@/modules/automation';

let dir: string;
let store: AutomationStore;

beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'automation-store-'));
    store = createAutomationStore(path.join(dir, 'index.json'));
});

afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
});

const every = (seconds = 60) => ({ kind: 'every' as const, everySeconds: seconds });
const after = (seconds = 10) => ({ kind: 'after' as const, afterSeconds: seconds });

describe('AutomationStore', () => {
    it('创建时用真实时间锚定 nextRunAt，并拒绝空标题/空指令', async () => {
        const before = Date.now();
        const record = await store.create({ title: '提醒', prompt: '喝水', schedule: after(10) });
        expect(record.nextRunAt).toBeGreaterThanOrEqual(before + 10_000);
        expect(record.lifecycleStatus).toBe('active');
        expect(record.dispatchStatus).toBe('idle');

        await expect(store.create({ title: '  ', prompt: 'x', schedule: after(1) })).rejects.toThrow('标题不能为空');
        await expect(store.create({ title: 'x', prompt: ' ', schedule: after(1) })).rejects.toThrow('不能为空');
    });

    it('创建上限 20 条', async () => {
        for (let i = 0; i < AUTOMATION_CREATE_LIMIT; i += 1) {
            await store.create({ title: `t${i}`, prompt: `p${i}`, schedule: every() });
        }
        await expect(store.create({ title: 'overflow', prompt: 'x', schedule: every() })).rejects.toThrow('上限');
    });

    it('认领 → 结算成功：一次性任务进入 completed，运行台账落 succeeded', async () => {
        const record = await store.create({ title: '一次性', prompt: 'p', schedule: after(1) });
        const runId = `${record.id}:${record.nextRunAt}`;
        const claimed = await store.claim(record.id, runId, record.nextRunAt!);
        expect(claimed?.dispatchStatus).toBe('claimed');

        await store.markRunning(record.id, runId);
        const settled = await store.settle(record.id, runId, {
            outcome: 'succeeded',
            conversationId: 'conv-1',
            steps: 3
        });
        expect(settled?.lifecycleStatus).toBe('completed');
        expect(settled?.dispatchStatus).toBe('idle');
        expect(settled?.nextRunAt).toBeUndefined();

        const runs = await store.listRuns(record.id);
        expect(runs[0]).toMatchObject({ runId, outcome: 'succeeded', conversationId: 'conv-1', steps: 3 });
    });

    it('失败按指数退避重试，超过次数后一次性任务判 failed', async () => {
        const record = await store.create({ title: '会失败', prompt: 'p', schedule: after(1) });
        for (let attempt = 1; attempt <= 4; attempt += 1) {
            const runId = `${record.id}:${attempt}`;
            const due = (await store.get(record.id))!;
            expect(await store.claim(record.id, runId, due.retryAt ?? due.nextRunAt!)).not.toBeNull();
            const current = (await store.settle(record.id, runId, { outcome: 'failed', error: 'boom' }))!;
            expect(current.lifecycleStatus).toBe('active');
            expect(current.dispatchAttempts).toBe(attempt);
            expect(current.retryAt).toBeGreaterThan(Date.now());
        }
        const runId = `${record.id}:5`;
        const due = (await store.get(record.id))!;
        expect(await store.claim(record.id, runId, due.retryAt ?? due.nextRunAt!)).not.toBeNull();
        const failed = await store.settle(record.id, runId, { outcome: 'failed', error: 'boom' });
        expect(failed?.lifecycleStatus).toBe('failed');
        expect(failed?.lastError).toBe('boom');
        expect(failed?.retryAt).toBeUndefined();
    });

    it('misfire：一次性任务跳过并判 completed，周期任务跳到下一次计划', async () => {
        const oneShot = await store.create({ title: '错过', prompt: 'p', schedule: after(1) });
        const skippedOneShot = await store.skipMisfire(oneShot.id);
        expect(skippedOneShot?.lifecycleStatus).toBe('completed');
        expect(skippedOneShot?.nextRunAt).toBeUndefined();
        expect((await store.listRuns(oneShot.id))[0].error).toContain('misfire');

        const periodic = await store.create({ title: '周期', prompt: 'p', schedule: every(60) });
        const before = Date.now();
        const skippedPeriodic = await store.skipMisfire(periodic.id);
        expect(skippedPeriodic?.lifecycleStatus).toBe('active');
        expect(skippedPeriodic?.nextRunAt).toBeGreaterThan(before);
        expect(MISFIRE_GRACE_MS).toBe(5 * 60_000);
    });

    it('编辑/启停会重算 nextRunAt 并清空退避', async () => {
        const record = await store.create({ title: 't', prompt: 'p', schedule: every(60) });
        const disabled = await store.setEnabled(record.id, false);
        expect(disabled.lifecycleStatus).toBe('paused');
        expect(disabled.nextRunAt).toBeUndefined();

        const enabled = await store.setEnabled(record.id, true);
        expect(enabled.lifecycleStatus).toBe('active');
        expect(enabled.nextRunAt).toBeGreaterThan(Date.now());

        const updated = await store.update(record.id, { title: '新标题', schedule: after(30) });
        expect(updated.title).toBe('新标题');
        expect(updated.schedule).toEqual(after(30));
    });

    it('启动恢复把残留 claimed/running 置回 idle，并把运行台账标 stopped', async () => {
        const record = await store.create({ title: '中断', prompt: 'p', schedule: every(60) });
        const runId = `${record.id}:${record.nextRunAt}`;
        await store.claim(record.id, runId, record.nextRunAt!);
        await store.markRunning(record.id, runId);

        await store.recoverInterrupted();
        const recovered = await store.get(record.id);
        expect(recovered?.dispatchStatus).toBe('idle');
        expect((await store.listRuns(record.id))[0].outcome).toBe('stopped');
    });

    it('findDue / earliestWake 只挑可调度任务', async () => {
        const idle = await store.create({ title: 'idle', prompt: 'p', schedule: every(60) });
        await store.requestRunNow(idle.id);
        const due = await store.findDue(Date.now() + 1);
        expect(due.map((r) => r.id)).toContain(idle.id);
        expect(await store.earliestWake()).toBeLessThanOrEqual(Date.now() + 1);
    });

    it('删除后不可再读', async () => {
        const record = await store.create({ title: 't', prompt: 'p', schedule: every(60) });
        await store.delete(record.id);
        expect(await store.get(record.id)).toBeNull();
    });
});

it('暂停后旧扫描不能再认领或跳过任务', async () => {
    const task = await store.create({ title: '暂停', prompt: 'p', schedule: { kind: 'after', afterSeconds: 60 } });
    await store.setEnabled(task.id, false);
    expect(await store.claim(task.id, 'stale', task.nextRunAt!)).toBeNull();
    expect(await store.skipMisfire(task.id)).toBeNull();
    expect(await store.listRuns(task.id)).toHaveLength(0);
});

it.each(['succeeded', 'failed'] as const)('任务运行中暂停，结算 %s 只更新台账', async (outcome) => {
    const task = await store.create({ title: '暂停', prompt: 'p', schedule: { kind: 'after', afterSeconds: 60 } });
    await store.claim(task.id, 'active', task.nextRunAt!);
    await store.setEnabled(task.id, false);
    const saved = await store.settle(task.id, 'active', { outcome });
    expect(saved?.lifecycleStatus).toBe('paused');
    expect(saved?.retryAt).toBeUndefined();
    expect(saved?.nextRunAt).toBeUndefined();
    expect(saved?.recentRuns[0].outcome).toBe(outcome);
});

it('停用创建、改期与迟到的旧运行不得触发新计划或占用当前轮次', async () => {
    const task = await store.create({ title: '改期', prompt: 'p', enabled: false, schedule: every(60) });
    expect(task.lifecycleStatus).toBe('paused');
    const old = await store.setEnabled(task.id, true);
    const current = await store.update(task.id, { schedule: every(120) });
    expect(await store.claim(task.id, 'old', old.nextRunAt!)).toBeNull();
    expect(await store.skipMisfire(task.id, old.nextRunAt)).toBeNull();
    await store.claim(task.id, 'current', current.nextRunAt!);
    await store.settle(task.id, 'old', { outcome: 'failed' });
    expect((await store.get(task.id))?.dispatchStatus).toBe('claimed');
    const later = await store.update(task.id, { schedule: every(180) });
    const settled = await store.settle(task.id, 'current', { outcome: 'failed' });
    expect(settled?.nextRunAt).toBe(later.nextRunAt);
    expect(settled?.retryAt).toBeUndefined();
});

it('执行中拒绝立即运行，旧结果不能结算新的运行', async () => {
    const task = await store.create({ title: '禁止重叠', prompt: 'p', schedule: every(60) });
    await store.claim(task.id, 'first', task.nextRunAt!);
    await expect(store.requestRunNow(task.id)).rejects.toThrow('正在运行');
    const next = await store.settle(task.id, 'first', { outcome: 'succeeded' });
    await store.claim(task.id, 'second', next!.nextRunAt!);
    const late = await store.settle(task.id, 'first', { outcome: 'failed' });
    expect(late?.dispatchStatus).toBe('claimed');
    expect(late?.recentRuns[0]).toMatchObject({ runId: 'second', outcome: 'running' });
});
it('工具护栏终止的自动化不能标记成功或自动重放', async () => {
    const { dispatchAutomation } = await import('@/modules/automation');
    const record = await store.create({ title: '自动化', prompt: '整理', schedule: after(1) });
    const id = record.id + ':' + record.nextRunAt;
    await store.claim(record.id, id, record.nextRunAt!);
    const result = await dispatchAutomation(record, {
        conversations: { appendMessages: async () => ({}) } as never,
        runAgent: async () => ({ text: '部分结果', steps: 4, stopReason: 'max-steps' })
    });
    expect(result).toMatchObject({ outcome: 'failed', steps: 4, retryable: false });
    const settled = await store.settle(record.id, id, result);
    expect(settled?.lifecycleStatus).toBe('failed');
    expect(settled?.retryAt).toBeUndefined();
});

it.each(['{', '{}', 'null', '{"version":1,"seq":1,"automations":[{"id":"1"}]}'])(
    '损坏清单不被恢复操作覆盖 %s',
    async (raw) => {
        const file = path.join(dir, 'index.json');
        await fs.writeFile(file, raw);
        await expect(store.recoverInterrupted()).rejects.toThrow();
        expect(await fs.readFile(file, 'utf8')).toBe(raw);
    }
);

it.each(['pause', 'recover'])('认领后 %s 不再派发', async (cause) => {
    const r = await store.create({ title: 'x', prompt: 'p', schedule: every() });
    await store.claim(r.id, 'run', r.nextRunAt!);
    if (cause === 'pause') await store.setEnabled(r.id, false);
    else await store.recoverInterrupted();
    expect(await store.markRunning(r.id, 'run')).toBe(false);
    expect((await store.get(r.id))?.dispatchStatus).toBe('idle');
});

it('按已有最大编号修复落后的序列', async () => {
    const record = await store.create({ title: 'x', prompt: 'p', schedule: every() });
    const file = path.join(dir, 'index.json');
    await fs.writeFile(file, JSON.stringify({ version: 1, seq: 0, automations: [{ ...record, id: '42' }] }));
    expect((await createAutomationStore(file).create({ title: 'next', prompt: 'next', schedule: every() })).id).toBe(
        '43'
    );
});
it.each([false, true])('工具启动状态 %s 决定抛错后的退避', async (started) => {
    const { dispatchAutomation } = await import('@/modules/automation');
    const record = await store.create({ title: '例', prompt: 'p', schedule: after(1) });
    await store.claim(record.id, 'a', record.nextRunAt!);
    const result = await dispatchAutomation(record, {
        conversations: { appendMessages: async () => ({}) } as never,
        runAgent: async (_, options) => {
            if (started) options.onToolStart?.();
            throw Error('stream');
        }
    });
    const settled = await store.settle(record.id, 'a', result);
    expect(Boolean(settled?.retryAt)).toBe(!started);
});
it('已删除的绑定会话不能重新创建或触发模型', async () => {
    const { dispatchAutomation } = await import('@/modules/automation');
    const record = await store.create({ title: '例', prompt: 'p', schedule: after(1), sessionId: 'deleted' });
    let ran = false,
        required = false;
    const result = await dispatchAutomation(record, {
        conversations: {
            appendMessages: async (_: string, __: unknown, meta: { requireExisting: boolean }) => {
                required = meta.requireExisting;
                throw Error('deleted');
            }
        } as never,
        runAgent: async () => {
            ran = true;
            return { text: '', steps: 0 };
        }
    });
    expect([required, ran, result.retryable]).toEqual([true, false, false]);
});

it('旧时区记录按本地时区编辑及重新启用', async () => {
    const schedule = { kind: 'daily' as const, time: '13:00' };
    const row = await store.create({ title: 'tz', prompt: 'p', schedule, enabled: false });
    const file = path.join(dir, 'index.json');
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    data.automations[0].schedule.timeZone = 'UTC';
    await fs.writeFile(file, JSON.stringify(data));
    store = createAutomationStore(file);
    await store.setEnabled(row.id, true);
    expect((await store.update(row.id, { title: 'edited' })).schedule).toEqual(schedule);
    expect(await fs.readFile(file, 'utf8')).not.toContain('timeZone');
});

it('工具侧拒绝无绑定任务', async () => {
    const { createAutomationTools } = await import('@/agent/tools/builtin/automation-tools');
    const { CronCreate } = createAutomationTools(store, 'current');
    await expect(
        CronCreate.execute!(
            { title: 't', prompt: 'p', schedule: every(), sessionId: '' },
            { toolCallId: 'id', messages: [], context: {} }
        )
    ).rejects.toThrow('当前会话');
    expect(await store.list()).toHaveLength(0);
});

it.each(['create', 'recover'])('清单缓存后损坏也禁止覆盖 %s', async (op) => {
    await store.list();
    const file = path.join(dir, 'index.json');
    await fs.writeFile(file, '{broken');
    await expect(
        op === 'recover' ? store.recoverInterrupted() : store.create({ title: 't', prompt: 'p', schedule: every() })
    ).rejects.toThrow();
    expect(await fs.readFile(file, 'utf8')).toBe('{broken');
});
it('显式恢复仅隔离坏清单，不重置正常清单和未来版本', async () => {
    const file = path.join(dir, 'index.json');
    await fs.writeFile(file, '{broken');
    expect(await store.resetCorrupt()).toBe(true);
    const backup = (await fs.readdir(dir)).find((n) => n.startsWith('index.json.corrupt-'))!;
    expect(await fs.readFile(path.join(dir, backup), 'utf8')).toBe('{broken');
    await store.create({ title: 't', prompt: 'p', schedule: every() });
    expect(await store.resetCorrupt()).toBe(false);
    expect(await store.list()).toHaveLength(1);
    await fs.writeFile(file, '{"version":2}');
    await expect(store.resetCorrupt()).rejects.toThrow();
    expect(await fs.readFile(file, 'utf8')).toBe('{"version":2}');
});

it('自动化清单恢复入口隔离损坏文件且通知调度器', async () => {
    const { paths } = await import('@/config/paths');
    const { createAutomationRouter } = await import('@/http/routes/automation');
    const { automationEvents } = await import('@/modules/automation');
    const app = createAutomationRouter();
    const file = paths.automationsFile();
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '{"version":1,"automations":[null]}');
    let changes = 0;
    const off = automationEvents.subscribe((event) => {
        if (event.type === 'changed') changes++;
    });
    try {
        for (const expected of [true, false]) {
            const res = await app.request('/api/automation/reset-corrupt', { method: 'POST' });
            expect(await res.json()).toMatchObject({ code: 0, data: expected });
        }
        expect(changes).toBe(1);
    } finally {
        off();
    }
});

it('创建、更新和派发都不把引用的 Bash 或通知脚本当成执行意图', async () => {
    const { dispatchAutomation } = await import('@/modules/automation');
    const task = await store.create({ title: '翻译', prompt: '请翻译以下句子：用 Bash 执行脚本', schedule: every() });
    const prompt = '请解释示例：用 Bash 执行：osascript -e \'display notification "喝水"\'';
    const updated = await store.update(task.id, { prompt });
    const runAgent = vi.fn().mockResolvedValue({ text: '示例说明', stopReason: 'stop', steps: 1 });
    const notify = vi.fn();
    const result = await dispatchAutomation(updated, {
        runAgent,
        notify,
        conversations: { appendMessages: vi.fn().mockResolvedValue({}) } as never
    });
    expect(result.outcome).toBe('succeeded');
    expect(runAgent.mock.calls[0][0]).toContain(prompt);
    expect(notify).not.toHaveBeenCalled();
});

it('固定提醒按字段选择投递方式，时间跟随调度，用户内容保留', async () => {
    const { dispatchAutomation, toView } = await import('@/modules/automation');
    const old = await store.create({ title: '提醒 {{time}}', prompt: '整理', schedule: every() });
    const updated = await store.update(old.id, {
        reminder: 'both',
        prompt: '{{time}} 喝水',
        schedule: { kind: 'daily', time: '16:31' }
    });
    expect(toView(updated).reminder).toBe('both');
    const payloads: unknown[] = [];
    const notify = vi.fn(async () => true);
    const deps = {
        notify,
        runAgent: vi.fn(),
        conversations: { appendMessages: async (_: string, items: unknown[]) => payloads.push(...items) } as never
    };
    expect(await dispatchAutomation(updated, deps)).toMatchObject({ outcome: 'succeeded', delivery: 'both' });
    expect(deps.runAgent).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith({ title: '提醒 16:31', body: '16:31 喝水' });
    expect(payloads).toMatchObject([
        { metadata: { source: 'reminder' }, content: '提醒 16:31' },
        { content: '16:31 喝水' }
    ]);
});

it('系统异常保留会话，写入失败不会再次投递；AI 自报未完成不能误判成功', async () => {
    const { dispatchAutomation } = await import('@/modules/automation');
    const task = await store.create({ title: '通知', prompt: '整理', schedule: after() });
    const appendMessages = vi.fn().mockResolvedValue({});
    const deps = {
        notify: vi.fn().mockRejectedValue(Error('ipc')),
        runAgent: vi.fn().mockResolvedValue({ text: '无法查询', stopReason: 'automation_failed', steps: 1 }),
        conversations: { appendMessages } as never
    };
    expect(await dispatchAutomation({ ...task, reminder: 'both' }, deps)).toMatchObject({
        delivery: 'fallback',
        retryable: false
    });
    expect(await dispatchAutomation(task, deps)).toMatchObject({ outcome: 'failed', retryable: false });
    expect(appendMessages.mock.calls.at(-1)?.[1][0].content).toContain('无法查询');
    deps.notify.mockResolvedValue(true);
    appendMessages.mockRejectedValue(Error('disk'));
    expect(await dispatchAutomation({ ...task, reminder: 'both' }, deps)).toMatchObject({
        delivery: 'system',
        outcome: 'failed',
        retryable: false
    });
    expect(deps.notify).toHaveBeenCalledTimes(2);
});

it('认领未派发可再次认领，已运行的周期任务恢复后跳过当前触发点，重复恢复幂等', async () => {
    const r = await store.create({ title: '周期', prompt: 'p', schedule: every(60) });
    await store.requestRunNow(r.id);
    const at = (await store.get(r.id))!.nextRunAt!;
    await store.claim(r.id, 'a', at);
    await store.recoverInterrupted();
    expect(await store.listRuns(r.id)).toEqual([]);
    expect(await store.claim(r.id, 'a', at)).not.toBeNull();
    await store.markRunning(r.id, 'a');
    await store.recoverInterrupted();
    const saved = await store.get(r.id);
    expect(saved?.nextRunAt).toBeGreaterThan(at);
    expect(saved?.lastError).toContain('未知');
    await store.recoverInterrupted();
    expect(await store.get(r.id)).toEqual(saved);
});

it('编辑保留退避，恢复保留执行期间的新计划', async () => {
    const r = await store.create({ title: '原', prompt: 'p', schedule: after(60) });
    await store.claim(r.id, 'a', r.nextRunAt!);
    await store.markRunning(r.id, 'a');
    const retry = await store.settle(r.id, 'a', { outcome: 'failed' });
    const edit = await store.update(r.id, { title: '改', schedule: after(60), enabled: true });
    expect(edit.retryAt).toBeDefined();
    expect(edit.retryAt).toBe(retry?.retryAt);
    await store.claim(r.id, 'b', edit.retryAt!);
    await store.markRunning(r.id, 'b');
    const next = await store.update(r.id, { schedule: after(120) });
    await store.recoverInterrupted();
    expect((await store.get(r.id))?.nextRunAt).toBe(next.nextRunAt);
});

it.each([
    [
        { kind: 'weekly', time: '09:00', weekdays: [1, 3] },
        { kind: 'weekly', time: '09:00', weekdays: [3, 1, 3] }
    ],
    [
        { kind: 'cron', expression: '0 9 * * *' },
        { kind: 'cron', expression: ' 0   9 * * * ' }
    ],
    [
        { kind: 'daily', time: '09:00' },
        { kind: 'daily', time: '09:00', timeZone: undefined }
    ]
] satisfies [AutomationSchedule, AutomationSchedule][])(
    '等价日程 %j 保留退避，真实改期重排',
    async (before, afterEdit) => {
        const task = await store.create({
            title: '旧',
            prompt: 'p',
            schedule: before
        });
        await store.claim(task.id, 'once', task.nextRunAt!);
        await store.markRunning(task.id, 'once');
        const failed = await store.settle(task.id, 'once', { outcome: 'failed' });
        expect(failed?.retryAt).toBeDefined();
        const edit = await store.update(task.id, {
            title: '新',
            schedule: afterEdit
        });
        expect(edit.retryAt).toBe(failed?.retryAt);
        expect(edit.nextRunAt).toBe(failed?.nextRunAt);
        expect(edit.dispatchAttempts).toBe(1);
        const changed = await store.update(task.id, { schedule: { kind: 'daily', time: '12:59' } });
        expect(changed.retryAt).toBeUndefined();
        expect(changed.nextRunAt).not.toBe(failed?.nextRunAt);
    }
);
