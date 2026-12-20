import { expect, it } from 'vitest';

import { summarizeUsage, summarizeCosts } from '@/pages/home/components/TokenUsageIndicator/summary';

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
