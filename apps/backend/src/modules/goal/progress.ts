import type { GoalView } from '@zhuixun/shared';
import { z } from 'zod';

const count = z.number().int().positive().max(1_000_000_000);
export const goalOptions = z.object({
    criteria: z.string().trim().max(2000).optional(),
    requireReview: z.boolean().optional(),
    requireArtifact: z.boolean().optional(),
    limits: z
        .object({
            tokens: count.optional(),
            minutes: count.optional(),
            tools: count.optional(),
            agents: count.optional(),
            amount: z.number().positive().optional(),
            currency: z.enum(['CNY', 'USD']).optional()
        })
        .refine((v) => !v.amount || !!v.currency)
        .optional()
});
const number = z.number().nonnegative();
export const progressSchema = goalOptions.extend({
    executionId: z.string().optional(),
    deliveryGroup: z.uuid().optional(),
    decision: z
        .object({
            action: z.enum(['accept', 'revise']),
            feedback: z.string().max(2000),
            at: number,
            evidence: z.string().regex(/^[a-f0-9]{64}$/),
            files: z.array(z.string())
        })
        .optional(),
    createdAt: number.optional(),
    endedAt: number.optional(),
    resolution: z.enum(['completed', 'stopped', 'exhausted']).optional(),
    instruction: z.string().optional(),
    revision: number.int().optional(),
    awaitingApproval: z.boolean().optional(),
    rounds: z
        .array(
            z.object({
                turnId: z.string(),
                endedAt: number,
                elapsedMs: number,
                summary: z.string(),
                tokens: number.optional(),
                tools: number,
                agents: number,
                runIds: z.array(z.string()),
                taskIds: z.array(z.string()),
                issue: z.string().optional(),
                needsInput: z.boolean().optional(),
                pendingApproval: z.boolean().optional(),
                proposalIds: z.array(z.string()).optional(),
                reviewed: z.boolean().optional(),
                missingPrice: z.boolean(),
                costs: z.object({ CNY: number.optional(), USD: number.optional() })
            })
        )
        .optional()
});
// 不同币种不能直接相加。无法确定剩余额度时必须暂停，不能当作用量为零。
export function budgetReason(goal: GoalView, ratio = 1) {
    const { limits, rounds = [] } = goal;
    if (!limits) return;
    const message = (name: string) =>
        ratio === 1 ? '已达' + name + '上限' : name + '已用至少 80%，请优先核对交付结果';
    if (
        (limits.tokens || limits.tools || limits.agents || limits.amount || limits.minutes) &&
        rounds.length < goal.roundsStarted
    )
        return '上轮缺少用量记录，请核对后新建任务';
    if (limits.tokens && rounds.some((r) => r.tokens == null)) return '缺少 Token 用量';
    if (limits.amount && rounds.some((r) => r.missingPrice || Object.keys(r.costs).some((c) => c !== limits.currency)))
        return '缺少单价或预算币种不匹配';
    for (const key of ['tokens', 'tools', 'agents'] as const) {
        const limit = limits[key];
        if (limit && rounds.reduce((n, r) => n + (r[key] ?? 0), 0) >= limit * ratio)
            return message({ tokens: ' Token ', tools: '工具调用', agents: '委派次数' }[key]);
    }
    if (limits.minutes && rounds.reduce((n, r) => n + r.elapsedMs, 0) >= limits.minutes * 60000 * ratio)
        return message('执行时长');
    const currency = limits.currency;
    if (limits.amount && currency && rounds.reduce((n, r) => n + (r.costs[currency] ?? 0), 0) >= limits.amount * ratio)
        return message('费用');
}
