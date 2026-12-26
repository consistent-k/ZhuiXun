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
        role: 'explorer',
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
it('内置角色不可删除，模型不可隐式回落，定时委派严格按启用名单', async () => {
    const builtin = await profiles();
    expect(builtin).toHaveLength(6);
    expect((await delegationOptions(true)).agents).toHaveLength(0);
    expect((await app.request('/api/agents/worker', { method: 'DELETE' })).status).toBe(400);
    const custom = { ...builtin[0], name: '文档助手', automation: true, apiKey: 'redacted-sample' };
    expect((await save('new', { ...custom, model: 'missing/model' })).status).toBe(400);
    const res = await save('new', custom);
    expect(res.status).toBe(200);
    expect(await res.text()).not.toContain('redacted-sample');
    const [created] = (await delegationOptions(true)).agents;
    expect(created).toMatchObject({ name: '文档助手', builtin: false });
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
    await fs.writeFile(file, JSON.stringify([r]));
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
    const other = row(id);
    await service.startRun(other, new AbortController());
    await service.recordRun({ ...other, state: 'completed' });
    expect((await listRuns()).some((r) => r.id === failed.id)).toBe(false);
    expect((await updatePlan(id, [{ taskId, status: 'completed', acceptance: '验收' }])).ok).toBe(false);
    const prev = await launch('failed');
    await launch('completed');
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
    const failed = Array.from({ length: 130 }, () => ({ ...row(id), role: 'worker', state: 'failed' }));
    const proposal = { ...row(id), role: 'worker', state: 'proposed' };
    const old = { id: randomUUID(), sessionId: id, state: 'denied' };
    const retry = { id: randomUUID(), sessionId: id, retryOf: old.id, state: 'completed' };
    db.history.unshift(...failed, proposal);
    db.workers = [...(db.workers ?? []), old, retry, ...failed, proposal];
    await fs.writeFile(file, JSON.stringify(db));
    try {
        const other = row(id);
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

it('恢复仅替换指定内置智能体，清除可选覆盖项，拒绝重名和自定义智能体', async () => {
    const before = await profiles();
    const original = before.find((a) => a.id === 'reviewer')!;
    const restore = (id: string) => app.request('/api/agents/' + id + '/restore-defaults', { method: 'POST' });
    const changed = {
        ...original,
        name: '测试审查角色',
        instructions: '测试职责',
        model: 'missing/model',
        enabled: false,
        automation: true,
        access: 'text',
        maxSteps: 1,
        maxTokens: 100,
        costLimit: 5,
        currency: 'USD'
    };
    expect((await save(original.id, changed)).status).toBe(200);
    expect((await save('new', original)).status).toBe(200);
    const custom = (await profiles()).find((a) => !a.builtin && a.name === original.name)!;
    expect((await restore(custom.id)).status).toBe(400);
    expect((await restore('missing')).status).toBe(400);
    expect((await restore(original.id)).status).toBe(400);
    expect((await profiles()).find((a) => a.id === original.id)).toMatchObject(changed);
    expect((await save(custom.id, { ...custom, name: '测试自定义角色' })).status).toBe(200);
    const others = (await profiles()).filter((a) => a.id !== original.id);
    expect((await restore(original.id)).status).toBe(200);
    const after = await profiles();
    expect(after.find((a) => a.id === original.id)).toStrictEqual(original);
    expect(after.filter((a) => a.id !== original.id)).toStrictEqual(others);
    expect((await app.request('/api/agents/' + custom.id, { method: 'DELETE' })).status).toBe(200);
});
