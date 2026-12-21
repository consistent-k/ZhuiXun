import type { UIMessage } from 'ai';
import { it, expect } from 'vitest';

import { goalReport } from '@/modules/chat/goal-report';
const g = { goal: '整理', sessionId: 's', status: 'running' as const, maxRounds: 3, roundsStarted: 1 };
const message: UIMessage = {
    id: 'a',
    role: 'assistant',
    metadata: { turnTokens: 120, estimatedCost: { currency: 'CNY', amount: 0.1 } },
    parts: [{ type: 'text', text: '核对完成\n<goal_done>' }]
};
const task = { id: '1', subject: '整理', status: 'pending' as const, blocks: [], blockedBy: [] };
it('同会话旧清单不会阻塞新目标，新建清单未完成、未登记产物时拒绝验收', () => {
    expect(goalReport(g, '1', message, true, false, [task], [task], []).issue).toBeUndefined();
    expect(goalReport(g, '1', message, true, false, [], [task], []).issue).toContain('清单');
    expect(goalReport({ ...g, requireArtifact: true }, '1', message, true, false, [], [], []).issue).toContain('文件');
    expect(goalReport(g, '1', message, true, true, [], [], []).issue).toContain('等待');
});
it('只采纳实际 reviewer 工具结果，主模型自述不能替代复核；用量与金额计入子任务', () => {
    const goal = { ...g, requireReview: true };
    expect(goalReport(goal, '1', message, true, false, [], [], []).issue).toContain('reviewer');
    const review: UIMessage = {
        ...message,
        parts: [
            {
                type: 'tool-Task',
                toolCallId: 'a',
                state: 'output-available',
                input: {},
                output: {
                    ok: true,
                    role: 'reviewer',
                    result: '已核对\n<review_pass>',
                    tokens: 10,
                    runId: 'run',
                    cost: { amount: 0.05, currency: 'USD' }
                }
            },
            ...message.parts
        ]
    };
    const result = goalReport(goal, '1', review, true, false, [], [], []);
    expect(result.issue).toBeUndefined();
    expect(result).toMatchObject({
        tokens: 130,
        agents: 1,
        runIds: ['run'],
        costs: { CNY: 0.1, USD: 0.05 },
        reviewed: true
    });
    review.parts.push({ type: 'tool-Edit', toolCallId: 'b', input: {}, state: 'output-available', output: {} });
    expect(goalReport(goal, '1', review, true, false, [], [], []).issue).toContain('reviewer');
});
it.each([
    ['Bash', { exitCode: 2 }],
    ['Edit', { success: false }],
    ['connector', { isError: true }]
] as const)('业务失败时不接受完成标记 %s', (name, output) => {
    const m: UIMessage = {
        ...message,
        parts: [
            { type: `tool-${name}`, toolCallId: 'x', state: 'output-available', input: {}, output },
            ...message.parts
        ]
    };
    expect(goalReport(g, '1', m, true, false, [], [], []).issue).toContain('未成功');
});
it('同一步写入与复核不能互证，后一步重新核对才放行；多名审查者结论不一则拒绝', () => {
    const pass = {
        type: 'tool-Task' as const,
        toolCallId: 'review',
        state: 'output-available' as const,
        input: {},
        output: { role: 'reviewer', ok: true, result: '核对完成\n<review_pass>' }
    };
    const m: UIMessage = {
        ...message,
        parts: [
            { type: 'tool-Edit', toolCallId: 'write', state: 'output-available', input: {}, output: {} },
            pass,
            ...message.parts
        ]
    };
    const verify = () => goalReport({ ...g, requireReview: true }, '1', m, true, false, [], [], []).issue;
    expect(verify()).toContain('reviewer');
    m.parts.splice(1, 0, { type: 'step-start' });
    expect(verify()).toBeUndefined();
    m.parts.splice(2, 0, { ...pass, toolCallId: 'other', output: { ...pass.output, result: '无法核验' } });
    expect(verify()).toContain('reviewer');
});
