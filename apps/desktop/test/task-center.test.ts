import { expect, it } from 'vitest';

import { rows, finished, usage } from '@/pages/automations/center';
it('运行、历史分组互斥，按开始或结束时间排序，保留各来源的原始标识', () => {
    const goal = { goal: '调研', sessionId: 's', maxRounds: 3, roundsStarted: 1, status: 'blocked' as const };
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
