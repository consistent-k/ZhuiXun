import { expect, it } from 'vitest';

import { deliveryLabel, matchesTask, displayState, rows, finished, usage } from '@/pages/automations/center';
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

it('按列表显示的验收状态和验收意见筛选，普通后台任务仍可按执行结果查找', () => {
    const goal = {
        goal: '交付',
        sessionId: 's',
        maxRounds: 1,
        executionId: 'g',
        revision: 1,
        createdAt: 1,
        rounds: [],
        roundsStarted: 1,
        status: 'blocked' as const,
        resolution: 'completed' as const
    };
    const decision = { feedback: '核对库存', evidence: 'v1', files: [], at: 2 };
    const list = rows({
        goals: [
            goal,
            { ...goal, executionId: 'a', decision: { ...decision, action: 'accept' } },
            { ...goal, executionId: 'r', decision: { ...decision, action: 'revise' } }
        ],
        jobs: [],
        automations: [{ automationId: 'auto', title: '汇总', scheduledAt: 1, runId: '1', outcome: 'succeeded' }]
    });
    for (const [key, status] of Object.entries({ g: 'pendingReview', a: 'accept', r: 'revise', 'auto-1': 'done' })) {
        const selected = list.filter((row) => matchesTask(row, status, ''));
        expect(selected.map((row) => row.key)).toEqual([key]);
        expect(displayState(selected[0])).toBe(status);
    }
    expect(list.filter((row) => matchesTask(row, 'accept', '库存')).map((r) => r.key)).toEqual(['a']);
    expect(list.filter((row) => matchesTask(row, 'all', '待验收')).map((r) => r.key)).toEqual(['g']);
});
