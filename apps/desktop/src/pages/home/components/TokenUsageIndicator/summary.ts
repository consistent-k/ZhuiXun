import type { UIMessage } from 'ai';

/** 历史缺失整轮用量时不能拿末步上下文冒充总量。 */
export function summarizeUsage(messages: readonly Pick<UIMessage, 'role' | 'metadata'>[]) {
    let total = 0,
        known = 0,
        replies = 0;
    for (const message of messages) {
        if (message.role !== 'assistant') continue;
        replies++;
        const tokens = (message.metadata as { turnTokens?: unknown } | undefined)?.turnTokens;
        if (
            typeof tokens !== 'number' ||
            tokens <= 0 ||
            !Number.isSafeInteger(tokens) ||
            !Number.isSafeInteger(total + tokens)
        )
            continue;
        total += tokens;
        known++;
    }
    return { total, known, replies };
}

/** 分币种汇总已落库估算，不能把人民币与美元相加，也不按新单价重算历史。 */
export function summarizeCosts(messages: readonly Pick<UIMessage, 'role' | 'metadata'>[]) {
    const amounts = new Map<string, { amount: number; count: number }>();
    for (const message of messages) {
        if (message.role !== 'assistant') continue;
        const cost = (message.metadata as { estimatedCost?: { currency?: unknown; amount?: unknown } } | undefined)
            ?.estimatedCost;
        if (
            !cost ||
            (cost.currency !== 'CNY' && cost.currency !== 'USD') ||
            typeof cost.amount !== 'number' ||
            !Number.isFinite(cost.amount) ||
            cost.amount < 0
        )
            continue;
        const prev = amounts.get(cost.currency) ?? { amount: 0, count: 0 };
        if (Number.isFinite(prev.amount + cost.amount))
            amounts.set(cost.currency, { amount: prev.amount + cost.amount, count: prev.count + 1 });
    }
    return Array.from(amounts, ([currency, value]) => ({ currency, ...value }));
}
