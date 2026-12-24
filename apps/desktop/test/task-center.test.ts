import { expect, it } from 'vitest';

import { deliveryLabel, rows, finished, usage } from '@/pages/automations/center';
it('运行、历史分组互斥，按开始或结束时间排序，保留各来源的原始标识', () => {
    const goal = {
        goal: '调研',
        sessionId: 's',
        maxRounds: 3,
        executionId: 'a3a65981-c698-48b4-ae4f-75fe17520c71',
        revision: 1,
        createdAt: 1,
        rounds: [],
        roundsStarted: 1,
        status: 'blocked' as const
    };
    const data = rows({
        jobs: [{ id: 'j', title: '整理', prompt: '整理', createdAt: 2, status: 'running' }],
        automations: [
            { automationId: 'a', title: '每日任务', scheduledAt: 3, runId: 'r', outcome: 'succeeded', endedAt: 5 }
        ],
        goals: [
            {
                ...goal,
                executionId: 'current',
                pausedByUser: true,
                note: '已暂停后续轮次',
                canResume: true,
                createdAt: 3
            },
            { ...goal, executionId: 'last', resolution: 'completed', endedAt: 1 }
        ]
    });
    expect(data.filter(finished).map((r) => r.key)).toEqual(['auto-r', 'last']);
    expect(data.filter((r) => !finished(r)).map((r) => r.state)).toEqual(['paused', 'running']);
    expect(
        usage({
            rounds: [
                {
                    elapsedMs: 20,
                    tools: 0,
                    agents: 0,
                    runIds: [],
                    missingPrice: true,
                    costs: { USD: 0.1, CNY: 1 }
                }
            ]
        })
    ).toContain('CNY 1 · USD 0.1 · 费用统计不完整');
});

it('区分执行结束、要求补交与人工验收通过', () => {
    const base = {
        goal: '报告',
        sessionId: 's',
        maxRounds: 3,
        executionId: 'a3a65981-c698-48b4-ae4f-75fe17520c71',
        revision: 1,
        createdAt: 1,
        rounds: [],
        roundsStarted: 1,
        status: 'blocked' as const
    };
    const done = { ...base, resolution: 'completed' as const };
    const decision = { feedback: '', evidence: 'v1', files: ['报告'], at: 100 };
    expect(deliveryLabel(base)).toBeUndefined();
    expect(deliveryLabel(done)).toBe('待验收');
    expect(deliveryLabel({ ...done, decision: { ...decision, action: 'revise' } })).toBe('已要求修改');
    expect(deliveryLabel({ ...done, decision: { ...decision, action: 'accept' } })).toBe('已验收');
});
