import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { AgentRun } from '@zhuixun/shared';
import { expect, it } from 'vitest';

import { paths } from '@/config/paths';
import { createDelegationRouter } from '@/http/routes/delegation';
import {
    delegationOptions,
    listRuns,
    clearRuns,
    updatePlan,
    profiles,
    unresolvedProposals
} from '@/modules/delegation';
import { getTaskStore } from '@/modules/tasks';
const app = createDelegationRouter();
const save = (id: string, data: unknown) =>
    app.request('/api/agents/' + id, { method: 'PUT', body: JSON.stringify(data) });
function row(sessionId: string): AgentRun {
    return {
        id: randomUUID(),
        mode: 'task',
        name: '调研',
        model: 'sample',
        sessionId,
        state: 'queued',
        description: '测试',
        tools: [],
        steps: 0,
        attempt: 1,
        automation: false,
        createdAt: Date.now()
    };
}
it('没有内置模板，模型不可隐式回落，定时委派严格按启用名单', async () => {
    expect(await profiles()).toEqual([]);
    expect((await delegationOptions(true)).agents).toHaveLength(0);
    const custom = {
        name: '文档助手',
        instructions: '检查文档',
        access: 'text',
        enabled: true,
        maxSteps: 6,
        maxTokens: 10000,
        automation: true,
        apiKey: 'redacted-sample'
    };
    expect((await save('new', { ...custom, model: 'missing/model' })).status).toBe(400);
    const res = await save('new', custom);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('redacted-sample');
    const [created] = (await delegationOptions(true)).agents;
    expect(created).toMatchObject({ name: '文档助手' });
    expect((await save(created.id, { ...created, enabled: false })).status).toBe(200);
    expect((await delegationOptions(true)).agents).toHaveLength(0);
    expect((await app.request('/api/agents/' + created.id, { method: 'DELETE' })).status).toBe(200);
});
it('关联清单的子任务按依赖和验收顺序推进，取消后同会话仅能重试一次原记录', async () => {
    const id = randomUUID();
    const service = await delegationOptions();
    const [a, b] = await getTaskStore().create(id, [{ subject: '查看' }, { subject: '汇总' }]);
    await updatePlan(id, [{ taskId: b.id, addBlockedBy: [a.id] }]);
    expect((await updatePlan(id, [{ taskId: b.id, status: 'completed' }])).ok).toBe(false);
    const first = { ...row(id), taskId: a.id };
    const second = { ...row(id), taskId: b.id };
    const controller = new AbortController();
    expect(await service.startRun(second, controller)).toContain('前置');
    expect(await service.startRun(first, controller)).toBeUndefined();
    const finish = () => updatePlan(id, [{ taskId: a.id, status: 'completed', acceptance: '已检查' }]);
    expect((await finish()).ok).toBe(false);
    expect((await app.request('/api/agent-runs/' + first.id + '/cancel', { method: 'POST' })).status).toBe(200);
    expect(controller.signal.aborted).toBe(true);
    await service.recordRun({ ...first, state: 'canceled' });
    expect((await finish()).ok).toBe(false);
    const retry = { ...row(id), taskId: a.id, retryOf: first.id };
    expect(
        await service.startRun({ ...retry, sessionId: randomUUID(), taskId: undefined }, new AbortController())
    ).toBeTruthy();
    expect(await service.startRun(retry, new AbortController())).toBeUndefined();
    expect(retry.attempt).toBe(2);
    await service.recordRun({ ...retry, state: 'completed', result: '检查完毕' });
    expect(await service.startRun({ ...retry, id: randomUUID() }, new AbortController())).toBeTruthy();
    expect((await updatePlan(id, [{ taskId: a.id, status: 'completed' }])).ok).toBe(false);
    expect((await updatePlan(id, [{ taskId: a.id, description: '受阻' }])).ok).toBe(false);
    expect(
        (await updatePlan(id, [{ taskId: a.id, subject: '改写', status: 'completed', acceptance: '失败' }])).ok
    ).toBe(false);
    expect(await finish()).toMatchObject({ ok: false, message: expect.stringContaining('wait_agent') });
    await service.collectRuns([first.id]);
    expect((await finish()).ok).toBe(false);
    await service.collectRuns([retry.id]);
    expect((await finish()).ok).toBe(true);
    expect((await listRuns()).find((r) => r.id === retry.id)?.acceptance).toBe('已检查');
    expect(await service.startRun(second, new AbortController())).toBeUndefined();
    await clearRuns(id);
    await service.recordRun({ ...second, state: 'completed' });
    expect((await listRuns()).some((r) => r.sessionId === id)).toBe(false);
});
it('重启只显示已中断，不复用执行许可', async () => {
    const r = row(randomUUID());
    const file = path.join(paths.sessionsDir(), '.delegation', 'runs.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify({ history: [r], latest: [], workers: [] }));
    expect(await listRuns()).toMatchObject([{ state: 'interrupted' }]);
    expect((await app.request('/api/agent-runs/' + r.id + '/cancel', { method: 'POST' })).status).toBe(409);
});
it('历史裁剪不释放失败任务，定时委派和过期重试不能覆盖新版本', async () => {
    const id = randomUUID(),
        service = await delegationOptions();
    const [task] = await getTaskStore().create(id, [{ subject: '核对' }]);
    const taskId = task.id;
    const launch = async (state: 'failed' | 'completed') => {
        const r = { ...row(id), taskId };
        expect(await service.startRun(r, new AbortController())).toBeUndefined();
        await service.recordRun({ ...r, state });
        return r;
    };
    const failed = await launch('failed');
    const file = path.join(paths.sessionsDir(), '.delegation', 'runs.json');
    const db = JSON.parse(await fs.readFile(file, 'utf8'));
    db.history.unshift(...Array.from({ length: 100 }, () => ({ ...row(id), state: 'completed' })));
    await fs.writeFile(file, JSON.stringify(db));
    const other = { ...row(id), independent: true };
    await service.startRun(other, new AbortController());
    await service.recordRun({ ...other, state: 'completed' });
    expect((await listRuns()).some((r) => r.id === failed.id)).toBe(false);
    expect((await updatePlan(id, [{ taskId, status: 'completed', acceptance: '验收' }])).ok).toBe(false);
    const prev = await launch('failed');
    const completed = await launch('completed');
    await service.collectRuns([completed.id]);
    expect((await listRuns()).find((r) => r.id === prev.id)?.canRetry).toBe(false);
    for (const extra of [{ automation: true }, { retryOf: prev.id }])
        expect(await service.startRun({ ...row(id), taskId, ...extra }, new AbortController())).toBeTruthy();
    expect((await updatePlan(id, [{ taskId, status: 'completed', acceptance: '验收' }])).ok).toBe(true);
});
it('补充依赖与重开前置任务均须保持已完成任务的依赖有效', async () => {
    const id = randomUUID();
    const [a, b] = await getTaskStore().create(id, [{ subject: '核对' }, { subject: '总结' }]);
    expect((await updatePlan(id, [{ taskId: b.id, status: 'completed' }])).ok).toBe(true);
    for (const patch of [
        { taskId: a.id, addBlocks: [b.id] },
        { taskId: b.id, addBlockedBy: [a.id] }
    ])
        expect((await updatePlan(id, [patch])).ok).toBe(false);
    expect((await updatePlan(id, [{ taskId: a.id, status: 'completed', addBlocks: [b.id] }])).ok).toBe(true);
    expect((await updatePlan(id, [{ taskId: a.id, status: 'pending' }])).ok).toBe(false);
});

it('展示历史超过上限仍能按旧提案查到重试验收结果，清理会话才移除引用', async () => {
    const id = randomUUID();
    const file = path.join(paths.sessionsDir(), '.delegation', 'runs.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const db = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{"history":[],"latest":[],"workers":[]}'));
    const older = { id: randomUUID(), sessionId: id, state: 'denied' };
    const replacement = { id: randomUUID(), sessionId: id, state: 'completed', retryOf: older.id };
    db.workers = [
        older,
        replacement,
        ...Array.from({ length: 110 }, () => ({ id: randomUUID(), sessionId: id, state: 'completed' })),
        ...(db.workers ?? [])
    ];
    await fs.writeFile(file, JSON.stringify(db));
    try {
        expect(await unresolvedProposals(id, [older.id])).toEqual([]);
        await clearRuns(id);
        expect(await unresolvedProposals(id, [older.id])).toEqual([older.id]);
    } finally {
        await clearRuns(id);
    }
});

it('保存裁剪无关联的历史失败终态，保留未处理提案和旧重试链', async () => {
    const id = randomUUID(),
        service = await delegationOptions();
    const file = path.join(paths.sessionsDir(), '.delegation', 'runs.json');
    await fs.mkdir(path.dirname(file), { recursive: true });
    const db = JSON.parse(await fs.readFile(file, 'utf8').catch(() => '{"history":[],"latest":[],"workers":[]}'));
    const failed = Array.from({ length: 130 }, () => ({ ...row(id), mode: 'propose', state: 'failed' }));
    const proposal = { ...row(id), mode: 'propose', state: 'proposed' };
    const old = { id: randomUUID(), sessionId: id, state: 'denied' };
    const retry = { id: randomUUID(), sessionId: id, retryOf: old.id, state: 'completed' };
    db.history.unshift(...failed, proposal);
    db.workers = [...(db.workers ?? []), old, retry, ...failed, proposal];
    await fs.writeFile(file, JSON.stringify(db));
    try {
        const other = { ...row(id), independent: true };
        await service.startRun(other, new AbortController());
        await service.recordRun({ ...other, state: 'completed' });
        const saved = JSON.parse(await fs.readFile(file, 'utf8'));
        expect(
            saved.workers.filter((w: AgentRun) => w.sessionId === id && w.state === 'failed').length
        ).toBeLessThanOrEqual(100);
        expect(saved.workers).toContainEqual(expect.objectContaining({ id: proposal.id }));
        expect(await unresolvedProposals(id, [old.id, proposal.id])).toEqual([proposal.id]);
    } finally {
        await clearRuns(id);
    }
});

it('模板按 UUID 存取，重名拒绝，删除最后一条后仍为空', async () => {
    const template = {
        name: '核对',
        instructions: '逐条比对',
        enabled: true,
        automation: false,
        access: 'read',
        maxSteps: 6,
        maxTokens: 5000
    };
    expect((await save('new', template)).status).toBe(200);
    expect((await save('new', template)).status).toBe(400);
    const [entry] = await profiles();
    expect((await save(entry.id, { ...template, name: '复查' })).status).toBe(200);
    expect((await app.request('/api/agents/' + entry.id, { method: 'DELETE' })).status).toBe(200);
    expect(await profiles()).toEqual([]);
});

it('补充指令只投递到指定运行，终态和无效输入被拒绝', async () => {
    const sessionId = randomUUID();
    const { pool } = await delegationOptions(false, sessionId);
    const r = row(sessionId);
    const agentId = randomUUID();
    const inbox: string[] = [];
    pool.threads.set(agentId, {
        agentId,
        task: { name: r.name, instructions: '验证', task: '检查', capabilities: [] },
        messages: [],
        row: r,
        controller: new AbortController(),
        inbox,
        done: Promise.resolve({ ok: true }),
        collected: false,
        accepting: true,
        terminal: false,
        scope: ''
    });
    const send = (id: string, message: string) =>
        app.request('/api/agent-runs/' + id + '/message', { method: 'POST', body: JSON.stringify({ message }) });
    expect((await send(r.id, '  ')).status).toBe(400);
    expect((await send(randomUUID(), '旧要求')).status).toBe(409);
    expect((await send(r.id, '补充证据')).status).toBe(200);
    expect(inbox).toEqual(['补充证据']);
    await clearRuns(sessionId);
    expect((await send(r.id, '后续')).status).toBe(409);
});

it.each([
    ['', '核对', 'pass', false],
    ['/doc', '有缺陷', 'revise', false],
    ['/doc', '核对', undefined, false],
    ['/doc', '核对', 'pass', true]
] as const)('清单独立复核须取证且明确通过 %s %s %s', async (source, result, verdict, ok) => {
    const id = randomUUID(),
        service = await delegationOptions();
    const [task] = await getTaskStore().create(id, [{ subject: '复核' }]);
    const review = { ...row(id), mode: 'review' as const, taskId: task.id };
    expect(await service.startRun(review, new AbortController())).toBeUndefined();
    const completed = { ...review, state: 'completed' as const, verdict, result, evidence: source ? [source] : [] };
    await service.recordRun(completed);
    await service.collectRuns([review.id]);
    expect((await updatePlan(id, [{ taskId: task.id, status: 'completed', acceptance: '核对' }])).ok).toBe(ok);
});

it('在途清单明确关联，领取失败后只允许按最新普通任务编号接管', async () => {
    const id = randomUUID(),
        service = await delegationOptions();
    const [task] = await getTaskStore().create(id, [{ subject: '调研' }]);
    const taskId = task.id;
    await updatePlan(id, [{ taskId, status: 'in_progress' }]);
    expect(await service.startRun(row(id), new AbortController())).toContain('taskId');
    const r = { ...row(id), taskId };
    expect(await service.startRun(r, new AbortController())).toBeUndefined();
    await service.recordRun({ ...r, state: 'failed', endedAt: Date.now() });
    const finish = (takeoverOf: string) =>
        updatePlan(id, [{ taskId, status: 'completed', takeoverOf, acceptance: '补读官网核实发布日期' }]);
    expect((await finish(r.id)).ok).toBe(false);
    await service.collectRuns([r.id]);
    expect((await finish(randomUUID())).ok).toBe(false);
    expect((await finish(r.id)).ok).toBe(true);
    expect((await listRuns()).find((x) => x.id === r.id)).toMatchObject({
        state: 'failed',
        acceptance: expect.stringContaining('接管')
    });
});

it('来源只在内存保留，领取后磁盘不含来源片段', async () => {
    const service = await delegationOptions(false);
    const r = {
        ...row(randomUUID()),
        independent: true,
        turnId: 'test',
        sources: [{ url: 'https://example.org', title: 'private-title', excerpt: 'private-excerpt' }]
    };
    await service.startRun(r, new AbortController());
    await service.recordRun({ ...r, state: 'completed' });
    await service.collectRuns([r.id], [r.id]);
    const db = await fs.readFile(path.join(paths.sessionsDir(), '.delegation', 'runs.json'), 'utf8');
    expect(db).not.toMatch(/private-title|private-excerpt|"independent"/);
    expect(r.sources[0].title).toBe('private-title');
});
