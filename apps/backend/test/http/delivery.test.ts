import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import type { GoalDetail, GoalView } from '@zhuixun/shared';
import { it, expect, vi } from 'vitest';

import { paths } from '@/config/paths';
import { createGoalRouter } from '@/http/routes/goal';
import { getConversationStore } from '@/modules/conversations';
import { GoalService, setGoalService, type GoalTurnEndEvent } from '@/modules/goal';
import { getPolicyEngine } from '@/modules/permission';
import { beginWorkspace, createWorkspaceTools } from '@/modules/workspace';

async function fixture() {
    let finish!: (event: GoalTurnEndEvent) => void;
    const deliver = vi.fn(() => 'started' as const);
    const service = new GoalService(
        {
            isBusy: () => false,
            deliver,
            emit: vi.fn(),
            onIdle: () => () => {},
            onTurnEnd: (fn) => {
                finish = fn;
                return () => {};
            }
        },
        true
    );
    await service.start();
    setGoalService(service);
    const sessionId = randomUUID();
    const dir = path.join(paths.sessionsDir(), sessionId, 'outputs');
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, 'report.txt');
    const app = createGoalRouter();
    const base = '/api/task-center/';
    const complete = async (goal: GoalView, done = true) => {
        const turnId = randomUUID();
        await getConversationStore().appendMessages(sessionId, [{ id: turnId, role: 'user', content: '生成报告' }], {
            title: '报告'
        });
        await beginWorkspace(sessionId, turnId, dir, [], true, goal.executionId);
        await fs.writeFile(file, '输出');
        await createWorkspaceTools(sessionId, turnId).register_artifact.execute!(
            { path: file, name: '报告' },
            { toolCallId: randomUUID(), messages: [], context: {} }
        );
        service.report(sessionId, goal.executionId!, {
            turnId,
            endedAt: Date.now(),
            elapsedMs: 2,
            summary: '已登记报告',
            taskIds: [],
            runIds: [],
            agents: 0,
            tools: 1,
            costs: {},
            missingPrice: false
        });
        finish({ sessionId, source: 'goal', outcome: 'completed', goalDone: done });
        return service.get(sessionId)!;
    };
    const check = async (goal: GoalView) => {
        const response = await app.request(base + goal.executionId);
        expect(response.status).toBe(200);
        const detail = ((await response.json()) as { data: GoalDetail }).data;
        return detail.delivery!;
    };
    const decide = (goal: GoalView, evidence: string, action: string, feedback = '') =>
        app.request(base + goal.executionId + '/decision', {
            method: 'POST',
            body: JSON.stringify({ revision: goal.revision, feedback, action, evidence })
        });
    const start = () => service.arm(sessionId, '交付报告', 1, { requireArtifact: true, criteria: '包含数据来源' });
    const close = async () => {
        service.forget(sessionId);
        await service.dispose();
    };
    return { service, sessionId, deliver, file, start, complete, check, decide, close };
}

it('验收绑定本次文件身份，外部变化、缺失、重复确认均不可签收', async () => {
    const h = await fixture();
    try {
        const goal = await h.complete(h.start());
        const first = await h.check(goal);
        expect(first.files).toEqual(['报告']);
        expect(goal.decision).toBeUndefined();
        await fs.writeFile(h.file, '内容已被外部修改');
        expect((await h.decide(goal, first.evidence, 'accept')).status).toBe(409);
        await fs.unlink(h.file);
        const missing = await h.check(goal);
        expect(missing.issue).toContain('不可访问');
        expect((await h.decide(goal, missing.evidence, 'accept')).status).toBe(409);
        await fs.writeFile(h.file, '新内容');
        const next = await h.check(goal);
        const results = await Promise.all([
            h.decide(goal, next.evidence, 'accept'),
            h.decide(goal, next.evidence, 'accept')
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    } finally {
        await h.close();
    }
});

it('重新交付保留独立执行、原标准与反馈，多轮验收重启后仍可追踪', async () => {
    const h = await fixture();
    try {
        const goal = await h.complete(h.start());
        const { evidence } = await h.check(goal);
        expect((await h.decide(goal, evidence, 'revise', '  ')).status).toBe(400);
        expect((await h.decide(goal, evidence, 'revise', '补齐来源')).status).toBe(200);
        expect((await h.decide(goal, evidence, 'revise', '重复请求')).status).toBe(409);
        expect(h.deliver).toHaveBeenCalledTimes(2);
        expect(h.deliver).toHaveBeenLastCalledWith(
            h.sessionId,
            expect.stringContaining('补齐来源'),
            'goal',
            expect.anything()
        );
        const next = await h.complete(h.service.get(h.sessionId)!);
        expect(next.executionId).not.toBe(goal.executionId);
        expect(next).toMatchObject({ criteria: goal.criteria, deliveryGroup: goal.executionId, requireArtifact: true });
        expect((await h.decide(next, (await h.check(next)).evidence, 'accept', '已核对')).status).toBe(200);
        await h.service.dispose();
        await h.service.start();
        const history = h.service.history();
        expect(history.find((g) => g.executionId === goal.executionId)?.decision).toMatchObject({
            action: 'revise',
            feedback: '补齐来源'
        });
        expect(history.find((g) => g.executionId === next.executionId)).toMatchObject({
            deliveryGroup: goal.executionId,
            decision: { action: 'accept', feedback: '已核对' }
        });
    } finally {
        await h.close();
    }
});

it('签收本身不改变文件证据，重启和原地替换不覆盖当时的验收依据', async () => {
    const h = await fixture();
    try {
        const goal = await h.complete(h.start());
        const { evidence } = await h.check(goal);
        expect((await h.decide(goal, evidence, 'accept')).status).toBe(200);
        expect((await h.check(goal)).evidence).toBe(evidence);
        await h.service.dispose();
        await h.service.start();
        await fs.writeFile(h.file, '后续修改，不应视为已签收');
        expect((await h.check(goal)).evidence).not.toBe(evidence);
        expect(h.service.history().find((g) => g.executionId === goal.executionId)?.decision?.evidence).toBe(evidence);
    } finally {
        await h.close();
    }
});

it('上一轮签收与重新交付不能打断正在执行的新任务', async () => {
    const h = await fixture();
    try {
        const goal = await h.complete(h.start());
        const { evidence } = await h.check(goal);
        const next = h.start();
        expect((await h.decide(goal, evidence, 'accept')).status).toBe(409);
        expect((await h.decide(goal, evidence, 'revise', '重交')).status).toBe(409);
        expect(h.service.get(h.sessionId)?.executionId).toBe(next.executionId);
    } finally {
        await h.close();
    }
});

it('验收时重新匹配来源会话的读取策略，不能凭旧核对标识接受已禁读的交付', async () => {
    const h = await fixture();
    const policy = vi.spyOn(getPolicyEngine(), 'evaluate');
    try {
        const goal = await h.complete(h.start());
        const { evidence } = await h.check(goal);
        policy.mockResolvedValue({ decision: 'deny', reason: 'test', source: 'user' });
        expect((await h.decide(goal, evidence, 'accept')).status).toBe(409);
        const latest = await h.check(goal);
        expect(latest.issue).toContain('不可访问');
        expect((await h.decide(goal, latest.evidence, 'accept')).status).toBe(409);
        expect(h.service.get(h.sessionId)?.decision).toBeUndefined();
    } finally {
        policy.mockRestore();
        await h.close();
    }
});

it('签收进度保存失败时撤销内存决定，可以重新核对后再签收', async () => {
    const h = await fixture();
    const goal = await h.complete(h.start());
    const { evidence } = await h.check(goal);
    const original = fs.rename;
    const rename = vi.spyOn(fs, 'rename');
    try {
        rename.mockImplementation(async (from, to) => {
            if (String(to).endsWith('.goal-checkpoints.json')) throw Error('磁盘已满');
            return original(from, to);
        });
        await expect(
            h.service.decideDelivery(goal.executionId!, goal.revision!, {
                action: 'accept',
                feedback: '',
                at: Date.now(),
                evidence,
                files: ['报告']
            })
        ).rejects.toThrow('验收状态无法保存');
        rename.mockRestore();
        const updated = h.service.get(h.sessionId)!;
        expect(updated.decision).toBeUndefined();
        expect((await h.decide(updated, evidence, 'accept')).status).toBe(200);
    } finally {
        rename.mockRestore();
        await h.close();
    }
});
