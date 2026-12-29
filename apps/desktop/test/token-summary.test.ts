import { expect, it } from 'vitest';

import { pickLatestUsage } from '@/hooks/useTokenUsage';
import { summarizeUsage, summarizeCosts, delegatedUsage } from '@/pages/home/components/TokenUsageIndicator/summary';

it('会话总量只计入已报告的整轮消耗，区分旧历史和异常导入值', () => {
    expect(
        summarizeUsage([
            { role: 'user', metadata: { turnTokens: 200 } },
            { role: 'assistant', metadata: { turnTokens: 1200, usage: { totalTokens: 24 } } },
            { role: 'assistant', metadata: { turnTokens: 35 } },
            { role: 'assistant', metadata: { usage: { totalTokens: 99 } } },
            { role: 'assistant', metadata: { turnTokens: -10 } },
            { role: 'assistant', metadata: { turnTokens: '100' } }
        ])
    ).toEqual({ total: 1235, known: 2, replies: 5 });
});

it('会话按币种汇总费用，未定价与负数忽略，零价计入已知条数', () => {
    const messages = [
        ['CNY', 1],
        ['USD', 2],
        ['CNY', 0],
        ['USD', -1],
        ['XXX', 30]
    ].map(([currency, amount]) => ({ role: 'assistant' as const, metadata: { estimatedCost: { currency, amount } } }));
    expect(summarizeCosts([...messages, { role: 'assistant' }])).toEqual([
        { currency: 'CNY', amount: 1, count: 2 },
        { currency: 'USD', amount: 2, count: 1 }
    ]);
});

it('子任务用量独立于主模型，重放去重，币种分开且不补造缺失用量', () => {
    const output = { runId: 'a', tokens: 21, cost: { currency: 'CNY', amount: 0.05 } };
    const values = [
        output,
        { results: [output, { ...output, runId: 'b', cost: { currency: 'USD', amount: 0.02 } }, { runId: 'c' }] }
    ];
    expect(
        delegatedUsage([
            {
                role: 'assistant',
                parts: values.map((value, i) => ({
                    type: 'tool-wait_agent' as const,
                    state: 'output-available' as const,
                    input: {},
                    toolCallId: String(i),
                    output: value
                }))
            }
        ])
    ).toEqual({
        total: 42,
        known: 2,
        replies: 3,
        costs: [
            { currency: 'CNY', amount: 0.05, count: 1 },
            { currency: 'USD', amount: 0.02, count: 1 }
        ]
    });
});

it('流式缺报不能沿用上一轮用量或显示伪造的合计', () => {
    const previous = { role: 'assistant' as const, metadata: { usage: { inputTokens: 4, outputTokens: 5 } } };
    expect(
        pickLatestUsage([previous, { role: 'assistant', metadata: { usageMissing: true, usage: { inputTokens: 1 } } }])
    ).toMatchObject({ hasUsage: false, usageMissing: true });
    expect(
        pickLatestUsage([
            previous,
            { role: 'assistant', metadata: { usageMissing: true, usage: { inputTokens: 1, outputTokens: 1 } } }
        ])
    ).toMatchObject({ hasUsage: true, usageMissing: true, totalTokens: 2 });
});

it('缺少分项时保留已知合计', () => {
    expect(
        pickLatestUsage([{ role: 'assistant', metadata: { usageMissing: true, usage: { totalTokens: 5000 } } }])
    ).toMatchObject({
        hasUsage: true,
        usageMissing: true,
        totalTokens: 5000,
        inputTokens: undefined,
        outputTokens: undefined
    });
});
