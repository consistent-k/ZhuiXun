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

/** 子任务消耗独立于主模型；同一调用可能在审批续跑里重放。 */
export function delegatedUsage(messages: readonly Pick<UIMessage, 'role' | 'parts'>[]) {
    const records: Pick<UIMessage, 'role' | 'metadata'>[] = [];
    const seen = new Set<string>();
    for (const m of messages) {
        if (m.role !== 'assistant') continue;
        for (const part of m.parts) {
            if (
                !(
                    part.type === 'tool-wait_agent' ||
                    (part.type === 'dynamic-tool' && part.toolName === 'wait_agent')
                ) ||
                part.state !== 'output-available'
            )
                continue;
            const batch = (part.output as { results?: unknown[] } | undefined)?.results;
            for (const row of Array.isArray(batch) ? batch : [part.output]) {
                const out = row as { runId?: unknown; cost?: unknown; tokens?: unknown } | undefined;
                if (typeof out?.runId !== 'string' || seen.has(out.runId)) continue;
                seen.add(out.runId);
                records.push({ role: 'assistant', metadata: { turnTokens: out.tokens, estimatedCost: out.cost } });
            }
        }
    }
    return { ...summarizeUsage(records), costs: summarizeCosts(records) };
}
