import { randomUUID } from 'node:crypto';

import type { AgentProfile, AgentRun } from '@zhuixun/shared';
import { ToolLoopAgent, stepCountIs, tool, type ToolLoopAgentSettings, type ToolSet } from 'ai';
import { z } from 'zod';

import { buildSubagentInstructions } from '@/agent/context/prompts';
import { createModel } from '@/agent/model/provider';
import type { ToolApprovalFn } from '@/agent/tools/approval-pipeline';
import { createSkillCallRepair } from '@/agent/tools/skill-call-repair';
import { createSkillTools } from '@/agent/tools/skill-tools';
import type { ResolvedModel } from '@/config/types';
import type { SkillRegistry } from '@/modules/skills';
import { createLogger } from '@/platform/logging/index';

import { DelegationQueue } from './delegation-queue';
import { workerProposal, workerInstructions, proposalFingerprint } from './worker-proposal';

const log = createLogger('Subagent');

/** 子 agent 工具循环最大步数：封顶成本、防绕圈（v1 同主模型）。 */
const SUBAGENT_MAX_STEPS = 25;
const TOKEN_LIMIT = 100_000;

/** 传给子 agent 的只读工具名（从主 agent 已构建的 shell 工具集里取子集）。 */
const READ_ONLY_SHELL = ['Read', 'Grep', 'Glob', 'LS'];

export interface SubagentContext {
    canPropose?: () => boolean;
    agents?: AgentProfile[];
    automation?: boolean;
    resolveModelRef?: (ref: string) => ResolvedModel | null;
    startRun?: (row: AgentRun, controller: AbortController) => Promise<string | undefined>;
    recordRun?: (row: AgentRun, fingerprint?: string) => Promise<void>;
    registry: SkillRegistry;
    modelConfig: ResolvedModel;
    /** 主 agent 已构建的 shell 工具集，取其只读子集给子 agent（共用工作目录语义）。 */
    shellTools: ToolSet;
    sessionId?: string;
    /** 审批函数（装配点按权限策略构建，无确认 UI：ask 一律拒绝）；缺省不审批。 */
    toolApproval?: ToolApprovalFn;
}

/** 只向子任务提供已授权的只读工具。模型、费用和审批均在后端解析。 */
export function createSubagentTools(ctx: SubagentContext): ToolSet {
    const queue = new DelegationQueue();
    const ids = ctx.agents?.map((a) => a.id) ?? ['explorer', 'planner', 'reviewer', 'writer'];
    if (!ids.length) return {};
    const fallback = ids.includes('explorer') ? 'explorer' : ids.includes('general') ? 'general' : ids[0];
    const catalog = ctx.agents?.map((a) => a.id + '=' + a.name).join('，') ?? ids.join('，');
    return {
        Task: tool({
            description:
                '委派独立只读子任务。可用角色：' +
                catalog +
                '。本轮最多 6 项，并行 2 项。任务清单的依赖需先验收。失败后使用 retryOf 指定原 runId，需重新提供完整任务。不要将敏感信息传给子任务。执行助手仅提议 Edit，不会写入文件。',
            inputSchema: z.object({
                description: z.string().trim().min(1).max(256),
                prompt: z.string().trim().min(1).max(60000).describe('完整任务、材料和验收条件，子任务看不到主会话'),
                subagent_type: z
                    .enum(ids as [string, ...string[]])
                    .optional()
                    .describe('指定可用角色 ID，优先使用 explorer'),
                taskId: z.string().trim().min(1).max(64).optional().describe('关联已有清单项'),
                criteria: z.string().trim().min(1).max(1000).optional().describe('可核验的验收条件'),
                retryOf: z.string().uuid().optional()
            }),
            execute: async ({ description, prompt, subagent_type, taskId, criteria, retryOf }, { abortSignal }) => {
                const role = subagent_type ?? fallback;
                const profile = ctx.agents?.find((p) => p.id === role);
                const rejected = (error: string) => ({ description, role, ok: false, error });
                if (ctx.automation && taskId) return rejected('定时任务不能关联交互清单');
                if (!ids.includes(role)) return rejected('智能体不可用');
                if (role === 'worker' && !ctx.canPropose?.())
                    return rejected('主会话尚无可用的 Edit，请先加载声明 Edit 的技能或改用只读角色');
                const config = profile?.model ? ctx.resolveModelRef?.(profile.model) : ctx.modelConfig;
                if (!config?.apiKey) return rejected('指定模型不可用，请检查智能体配置');
                const price = config.pricing;
                if (profile?.costLimit && (!price || price.currency !== profile.currency))
                    return rejected('未配置对应币种的模型价格，无法执行预算检查');
                const controller = new AbortController();
                const signal = abortSignal ? AbortSignal.any([abortSignal, controller.signal]) : controller.signal;
                const row: AgentRun = {
                    id: randomUUID(),
                    sessionId: ctx.sessionId,
                    name: profile?.name ?? role,
                    description,
                    role,
                    taskId,
                    criteria,
                    retryOf,
                    attempt: 1,
                    model: profile?.model ?? config.modelName,
                    state: 'queued',
                    steps: 0,
                    createdAt: Date.now(),
                    tools: [],
                    automation: !!ctx.automation
                };
                const meta = () => ({
                    description,
                    role,
                    agentName: row.name,
                    runId: row.id,
                    model: row.model,
                    steps: row.steps,
                    tokens: row.tokens,
                    cost: row.cost,
                    elapsedMs: Date.now() - row.createdAt
                });
                const fail = (error: string) => {
                    row.state = signal.aborted ? 'canceled' : 'failed';
                    row.error = error;
                    return { ...meta(), ok: false, error, canceled: signal.aborted };
                };

                let started = false,
                    acquired = false;
                try {
                    let issue: string | undefined;
                    acquired = await queue.acquire(signal, async () => {
                        issue = await ctx.startRun?.(row, controller);
                        started = !issue;
                        return started;
                    });
                    if (!acquired) return rejected(issue || '本轮已接纳 6 个子任务，请根据已有结果完成工作。');
                    signal.throwIfAborted();
                    row.state = 'running';
                    await ctx.recordRun?.(row);
                    const tools: ToolSet = {};
                    const read = !ctx.automation && profile?.access !== 'text';
                    if (read) {
                        for (const key of READ_ONLY_SHELL) if (ctx.shellTools[key]) tools[key] = ctx.shellTools[key];
                    }
                    const available: ToolSet = read
                        ? {
                              ...createSkillTools(ctx.registry, {
                                  documentsOnly: true,
                                  getAvailableTools: () => available
                              }),
                              ...tools
                          }
                        : tools;
                    const reads = new Map<string, string>();
                    const base =
                        role === 'planner' || role === 'writer' || role === 'reviewer' || role === 'explorer'
                            ? role
                            : 'general';
                    const instructions = [
                        read
                            ? buildSubagentInstructions(ctx.registry.getCatalog(), base)
                            : '你是文本子任务助手，只可依据给定材料工作，不能使用工具或声称已经执行外部操作。',
                        profile?.instructions,
                        role === 'worker' ? workerInstructions : undefined
                    ]
                        .filter(Boolean)
                        .join('\n');
                    let limit = '',
                        knownTokens = 0,
                        knownCost = 0,
                        completeUsage = true,
                        priced = !!price;
                    const agent = new ToolLoopAgent({
                        model: createModel(config),
                        instructions,
                        tools: available,
                        maxRetries: 1,
                        ...(read ? { repairToolCall: createSkillCallRepair(ctx.registry) } : {}),
                        stopWhen: [stepCountIs(profile?.maxSteps ?? SUBAGENT_MAX_STEPS), () => !!limit],
                        onStepEnd: async (step) => {
                            row.steps++;
                            row.tools.push(...step.toolCalls.slice(0, 20).map((t) => t.toolName));
                            if (role === 'worker')
                                for (const r of step.toolResults) {
                                    const path = (r.input as { path?: string })?.path;
                                    const content = (r.output as { content?: string })?.content;
                                    if (r.toolName === 'Read' && path && typeof content === 'string')
                                        reads.set(path, content);
                                }
                            const { inputTokens, outputTokens, totalTokens } = step.usage;
                            const used =
                                totalTokens ??
                                (inputTokens != null && outputTokens != null ? inputTokens + outputTokens : undefined);
                            // SDK 的 addTokenCounts 只有两侧都缺报时才返回 undefined，单侧缺报会返回另一侧的部分和。
                            completeUsage &&=
                                inputTokens != null &&
                                outputTokens != null &&
                                used != null &&
                                Number.isFinite(used) &&
                                used >= 0;
                            if (!completeUsage) limit = '用量缺失，无法继续检查预算';
                            knownTokens += used ?? 0;
                            row.tokens = completeUsage ? knownTokens : undefined;
                            if (price && inputTokens != null && outputTokens != null && priced) {
                                knownCost += (inputTokens * price.input + outputTokens * price.output) / 1000000;
                                row.cost = { currency: price.currency, amount: knownCost };
                            } else {
                                priced = false;
                                row.cost = undefined;
                            }
                            if (knownTokens >= (profile?.maxTokens ?? TOKEN_LIMIT)) limit = '达到用量上限';
                            if (profile?.costLimit && (!priced || knownCost >= profile.costLimit))
                                limit = priced ? '达到费用上限' : '用量缺失，无法继续检查预算';
                            await ctx.recordRun?.(row);
                        },
                        ...(ctx.toolApproval
                            ? { toolApproval: ctx.toolApproval as unknown as ToolLoopAgentSettings['toolApproval'] }
                            : {})
                    });
                    const result = await agent.generate({
                        prompt: criteria ? prompt + '\n验收要求：' + criteria : prompt,
                        abortSignal: signal
                    });
                    signal.throwIfAborted();
                    if (limit || result.finishReason !== 'stop' || !result.text.trim())
                        return fail(
                            limit ||
                                (result.finishReason === 'length'
                                    ? '输出被截断'
                                    : row.steps >= (profile?.maxSteps ?? SUBAGENT_MAX_STEPS)
                                      ? '达到步数上限'
                                      : '未返回完整结论')
                        );
                    const proposal = role === 'worker' ? workerProposal(result.text, reads) : undefined;
                    if (role === 'worker' && !proposal) return fail('提案缺少已读取的原文或唯一匹配，请核对目标文件');
                    // 返回提案不代表交付，只有主会话审批、写入并复读成功才能完成。
                    row.state = proposal ? 'proposed' : 'completed';

                    row.result = proposal
                        ? '已生成修改提案。请将 proposal 的全部字段（含 proposal_id 和 expected_version）原样交给 Edit，写入验证成功后才能验收。'
                        : result.text.length > 4000
                          ? result.text.slice(0, 4000) + '…（完整结论见原会话）'
                          : result.text;
                    // 先提交验收状态，避免向主模型返回无法匹配的提案或虚假的成功记录。
                    row.endedAt = Date.now();
                    started = false;
                    try {
                        await ctx.recordRun?.(row, proposal ? proposalFingerprint(proposal) : undefined);
                    } catch {
                        return fail('执行记录未能保存，请重新核对后再委派');
                    }
                    return {
                        ...meta(),
                        ok: true,
                        proposal: proposal ? { ...proposal, proposal_id: row.id } : undefined,
                        result: proposal ? row.result : result.text
                    };
                } catch (error) {
                    if (signal.aborted) return fail('子任务已取消');
                    log.error('子任务执行失败', { role, err: error });
                    return fail('子任务执行失败，请检查模型配置或服务状态');
                } finally {
                    if (acquired) queue.release();
                    if (started) {
                        row.endedAt = Date.now();
                        await ctx.recordRun?.(row).catch(() => log.warn('子任务记录保存失败'));
                    }
                }
            }
        })
    };
}
