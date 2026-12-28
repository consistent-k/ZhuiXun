import type { ExecutionUsage, AgentRun } from '@zhuixun/shared';
import type { LanguageModelUsage } from 'ai';

import type { ResolvedModel } from '@/config/types';
// 按本轮实际使用的模型与单价快照估算。缺少任一方向用量时不能以 0 替代。
export function estimateTurn(config: ResolvedModel, usage: LanguageModelUsage) {
    const price = config.pricing;
    const { inputTokens, outputTokens } = usage;
    if (
        !price ||
        !['CNY', 'USD'].includes(price.currency) ||
        inputTokens == null ||
        outputTokens == null ||
        ![price.input, price.output, inputTokens, outputTokens].every((n) => Number.isFinite(n) && n >= 0)
    )
        return {};
    const amount = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
    return Number.isFinite(amount) ? { estimatedCost: { currency: price.currency, amount } } : {};
}

// 不把缺报的子 Agent 用量当作零。不同供应商的费用按币种累加。
export function executionUsage(
    tokens: number | undefined,
    cost: AgentRun['cost'],
    tools: number,
    children: unknown[]
): ExecutionUsage {
    const result: ExecutionUsage = {
        tokens,
        costs: {},
        missingPrice: false,
        tools,
        agents: 0,
        runIds: []
    };
    function add(value: AgentRun['cost']) {
        if (!value || !['CNY', 'USD'].includes(value.currency) || !Number.isFinite(value.amount) || value.amount < 0) {
            result.missingPrice = true;
            return;
        }
        result.costs[value.currency] = (result.costs[value.currency] ?? 0) + value.amount;
    }
    add(cost);
    for (const child of children.flatMap((item) =>
        Array.isArray((item as { results?: unknown })?.results) ? (item as { results: unknown[] }).results : [item]
    )) {
        const out = child as { runId?: string; cost?: AgentRun['cost']; tokens?: number } | undefined;
        // 启动前拒绝没有运行记录，不应污染已执行任务的预算。
        if (typeof out?.runId !== 'string' || !out.runId || result.runIds.includes(out.runId)) continue;
        result.agents++;
        result.runIds.push(out.runId);
        result.tokens =
            result.tokens != null && out?.tokens != null && Number.isFinite(out.tokens) && out.tokens >= 0
                ? result.tokens + out.tokens
                : undefined;
        add(out?.cost);
    }
    return result;
}
