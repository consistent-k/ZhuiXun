import type { RunAgentFn } from '@zhuixun/channels-core';
import type { ExecutionUsage } from '@zhuixun/shared';
import { ToolChoiceViolationError, ToolLoopAgent, toUIMessageStream, type ToolSet } from 'ai';
import type { LanguageModelUsage, ModelMessage, StepResult } from 'ai';

import { capabilitiesOf } from '@/agent/context/capabilities';
import { buildUnattendedInstructions, buildRuntimeContext } from '@/agent/context/prompts';
import { createLoopGuard } from '@/agent/loop/guard';
import { createModel } from '@/agent/model/provider';
import { estimateTurn, executionUsage } from '@/agent/runtime/usage';
import { WebReader } from '@/agent/tools/builtin/web-reader';
import { ToolAssembly } from '@/agent/tools/core/assembly';
import { submissions } from '@/agent/tools/core/submission';
import { createSubagentTools } from '@/agent/tools/delegation/subagent-tools';
import { createSkillCallRepair } from '@/agent/tools/skills/skill-call-repair';
import { createSkillTools } from '@/agent/tools/skills/skill-tools';
import { activeModel } from '@/config/model';
import { hasModelAuth } from '@/config/model-auth';
import { getAppSettings, getWebSettings } from '@/config/settings-store';
import { delegationOptions } from '@/modules/delegation';
import { buildPersonaSection } from '@/modules/persona';
import type { SkillRegistry } from '@/modules/skills';
import { createLogger } from '@/platform/logging/index';
import type { SandboxPolicy } from '@/platform/sandbox';

import { asToolApproval, buildToolApproval } from '../assembly/approval';
import { createWebToolsSafely, memoryTools } from '../assembly/tools';

const log = createLogger('Agent');

/** 渠道（IM）agent 单轮最大步数：无人值守、无「继续」入口，取保守值。 */
const CHANNEL_MAX_STEPS = 20;

async function unattendedTools(
    registry: SkillRegistry,
    allowedSkills: string[] | undefined,
    sandbox: SandboxPolicy | undefined,
    kind: 'channel' | 'automation' | 'job'
) {
    const isolated = !!sandbox && sandbox.mode !== 'host';
    let mcpTools: ToolSet = {};
    try {
        mcpTools = isolated ? {} : await registry.getMCPAdapter().getAllTools();
    } catch (error) {
        log.error(
            kind === 'channel'
                ? '渠道 agent 加载 MCP 工具失败，本轮仅用技能工具'
                : '自动化任务加载 MCP 工具失败，本轮仅用技能工具',
            { err: error }
        );
    }

    const preset = allowedSkills && allowedSkills.length > 0 ? new Set(allowedSkills) : null;
    const skillTools: ToolSet = {};
    for (const skill of isolated ? [] : await registry.loadEnabled()) {
        if ((!preset || preset.has(skill.id)) && skill.tools) Object.assign(skillTools, skill.tools);
    }

    // load_skill / list_skills 只读（仅返回技能说明，不注入工具），无人值守下安全；
    // 若不挂载，systemPrompt 中的技能目录将无法使用。
    const metaTools = createSkillTools(registry, {
        documentsOnly: isolated,
        getAvailableTools: () => tools
    }) as ToolSet;
    const assembly = new ToolAssembly();
    const tools = assembly.tools;
    assembly.mount('meta', metaTools);
    assembly.mount('mcp', mcpTools);
    assembly.mount('skill', skillTools);

    return { assembly, tools, isolated };
}

// 纯文本可以直接提交。发现工具和派发成功不代表实际执行成功，子任务只认领取到的结果。
function allBusinessCallsFailed(steps: StepResult<ToolSet>[], assembly: ToolAssembly) {
    // 只读调研本身可以是目标，但不能抵消发送、写入等操作的失败。未知 MCP 沿用业务调用口径。
    const kind = (name: string) => {
        const source = assembly.source(name);
        if (source === 'meta' || source === 'submission') return;
        if (source === 'delegation') {
            if (name === 'spawn_agent' || name === 'resume_agent') return 'dispatch';
            return name === 'wait_agent' ? 'receipt' : undefined;
        }
        if (
            (source === 'web' && (name === 'WebSearch' || name === 'WebFetch')) ||
            (source === 'builtin' && name === 'read_memory')
        )
            return 'read';
        return 'action';
    };
    // 无人值守委派只能产出文本，领取结果不能证明发送、写入等操作成功。
    let delegated = false;
    let received = false;
    let attemptedAction = false;
    let attemptedRead = false;
    let readSucceeded = false;
    for (const step of steps) {
        for (const call of step.toolCalls) {
            const category = kind(call.toolName);
            if (category === 'read') attemptedRead = true;
            else if (category === 'action') attemptedAction = true;
            else if (category) delegated = true;
        }
        for (const result of step.toolResults) {
            const category = kind(result.toolName);
            if (!category || category === 'dispatch') continue;
            const out = result.output as {
                ok?: boolean;
                success?: boolean;
                isError?: boolean;
                error?: unknown;
                exitCode?: number;
                pending?: boolean;
                replayed?: boolean;
            } | null;
            if (
                out != null &&
                out.ok !== false &&
                out.success !== false &&
                !out.error &&
                !out.isError &&
                !out.exitCode &&
                !out.pending &&
                !out.replayed
            ) {
                if (category === 'action') return false;
                if (category === 'receipt') received = true;
                else readSucceeded = true;
            }
        }
    }
    return attemptedAction || (delegated ? !received : attemptedRead && !readSucceeded);
}

function unattendedAgent(
    model: ReturnType<typeof createModel>,
    registry: SkillRegistry,
    assembly: ToolAssembly,
    instructions: string,
    sessionId?: string,
    sandbox?: SandboxPolicy,
    hasPending?: () => boolean,
    account?: (usage: LanguageModelUsage) => void,
    terminal?: ReturnType<typeof submissions>
) {
    const tools = assembly.tools;
    const prefs = getAppSettings();
    const guard = createLoopGuard({ maxSteps: CHANNEL_MAX_STEPS, repeatLimit: prefs.repeatErrorLimit });
    const agent = new ToolLoopAgent({
        model,
        instructions,
        tools,
        repairToolCall: createSkillCallRepair(registry),
        onLanguageModelCallEnd: account ? ({ usage }) => account(usage) : undefined,
        prepareStep: terminal
            ? ({ stepNumber, messages }) => {
                  // 最后一次调用专用于结算。倒数第二步若仍有子任务，先批量领取。
                  if (stepNumber >= CHANNEL_MAX_STEPS - 1)
                      return { activeTools: ['submit_automation'], toolChoice: 'required' as const };
                  if (hasPending?.())
                      return stepNumber === CHANNEL_MAX_STEPS - 2
                          ? {
                                activeTools: ['wait_agent'],
                                toolChoice: 'required' as const,
                                messages: [
                                    ...messages,
                                    {
                                        role: 'user' as const,
                                        content: '本步调用 wait_agent({all:true}) 领取全部结果，下一步提交执行结论。'
                                    }
                                ]
                            }
                          : { toolChoice: 'required' as const };
                  if (stepNumber === CHANNEL_MAX_STEPS - 2)
                      return {
                          activeTools: Object.keys(tools).filter(
                              (name) => !['spawn_agent', 'resume_agent'].includes(name)
                          )
                      };
                  return undefined;
              }
            : undefined,
        stopWhen: terminal ? [terminal.stop, ...guard.stopWhen] : guard.stopWhen,
        maxRetries: prefs.modelMaxRetries,
        toolApproval: asToolApproval(
            buildToolApproval(sessionId, sandbox ? { sandbox } : undefined, {
                hasUi: false,
                mcpToolNames: assembly.mcpNames
            })
        )
    });
    return { agent, guard };
}
/**
 * 渠道（IM）headless runAgent 工厂：无 HTTP、直接吃 ModelMessage[]、吐 UI message stream，
 * 供 core/channels 的 processMessage 调用（见 tech-design 的 headless runAgent 契约）。
 *
 * 受限工具集（无人值守安全底线）：只挂 **MCP 工具 + 白名单技能工具 + 只读技能元工具（load_skill / list_skills）**，
 * **不挂 Bash/Write/交互/记忆**——渠道场景没有前端确认 UI，绝不能自动放行高危工具。
 * 仍挂同一套声明式策略（无确认 UI，ask 一律拒绝），让团队基线对 MCP 工具同样生效。每次调用重新解析激活模型，随「设置」热更。
 *
 * @param registry 技能注册表
 * @param allowedSkills 渠道可用技能白名单（缺省=全部已启用技能的工具）
 */
export function createChannelRunAgent(
    registry: SkillRegistry,
    allowedSkills?: string[],
    policy?: SandboxPolicy
): RunAgentFn {
    return async (messages: ModelMessage[], opts) => {
        const config = activeModel();
        if (!config || !hasModelAuth(config)) {
            throw new Error('未配置激活模型，无法在渠道中调用 AI');
        }
        const model = createModel(config);

        const sandbox = policy;
        const { assembly, tools, isolated } = await unattendedTools(registry, allowedSkills, sandbox, 'channel');
        const catalog = registry.getCatalog({ omitEmpty: true });
        const instructions = [
            buildUnattendedInstructions('channel', capabilitiesOf(tools), catalog, isolated),
            buildPersonaSection(),
            buildRuntimeContext()
        ]
            .filter((section): section is string => !!section)
            .join('\n\n');

        log.info('创建 ChannelAgent', { toolCount: Object.keys(tools).length, sessionId: opts.sessionId });
        // 无人值守：显式步数上限（20）+ 重复熔断，避免静默截停或绕圈消耗；渠道无「继续」按钮，上限保守。
        const { agent } = unattendedAgent(model, registry, assembly, instructions, opts.sessionId, sandbox);
        const result = await agent.stream({ messages, abortSignal: opts.abortSignal });
        // AI SDK v7 已弃用 result.toUIMessageStream()（v8 移除），改用独立 toUIMessageStream({ stream })。
        return { toUIMessageStream: () => toUIMessageStream({ stream: result.stream }) };
    };
}

/** 自动化任务一次无人值守执行的结果。 */
export interface AutomationRunResult {
    usage?: ExecutionUsage;
    text: string;
    steps: number;
    stopReason?: string;
}

/** 自动化任务 headless 执行函数：吃一段 prompt、跑到完成、返回最终文本与步数。 */
export type AutomationRunFn = (
    prompt: string,
    opts: { sessionId?: string; abortSignal?: AbortSignal; onToolStart?: () => void }
) => Promise<AutomationRunResult>;

/**
 * 定时任务与后台 Job 的 headless 执行工厂。
 *
 * 不挂终端、文件、交互和 Cron/Job/Goal 工具。定时任务可使用受控 Web 抓取与记忆读写，
 * Job 沿用原有工具集。复用审批管线并声明没有确认 UI。
 */
export function createAutomationRunAgent(
    registry: SkillRegistry,
    {
        kind = 'automation',
        allowedSkills,
        policy
    }: {
        policy?: SandboxPolicy;
        kind?: 'automation' | 'job';
        allowedSkills?: string[];
    } = {}
): AutomationRunFn {
    return async (prompt, opts) => {
        const config = activeModel();
        if (!config || !hasModelAuth(config)) throw new Error('未配置激活模型，无法执行自动化任务');
        const model = createModel(config);

        const reader = new WebReader(config);
        const sandbox = policy;
        const { assembly, tools, isolated } = await unattendedTools(registry, allowedSkills, sandbox, kind);
        let pool: Awaited<ReturnType<typeof delegationOptions>>['pool'] | undefined;
        let hasPending: (() => boolean) | undefined;
        const terminal = kind === 'automation' ? submissions(['submit_automation']) : undefined;
        if (terminal) assembly.mount('submission', terminal.tools);
        if (kind === 'automation') {
            // 定时检查可用受控抓取替代 curl，并用全局记忆保存进度，只挂载读写能力。
            if (sandbox?.network !== 'ask' || getWebSettings().allowedHosts?.length)
                assembly.mount('web', createWebToolsSafely(sandbox, opts.sessionId, reader));
            // 无人值守场景需显式启用，子任务只接收文本，不能继承主任务连接器、文件或技能工具。
            const delegation = await delegationOptions(true);
            pool = delegation.pool;
            hasPending = () => delegation.pool.pending().length > 0;
            if (delegation.agents.length)
                assembly.mount(
                    'delegation',
                    createSubagentTools({
                        ...delegation,
                        registry,
                        modelConfig: config,
                        shellTools: {},
                        sessionId: opts.sessionId
                    })
                );
            const { read_memory, write_memory } = await memoryTools({ sessionId: opts.sessionId });
            if (read_memory && write_memory) assembly.mount('builtin', { read_memory, write_memory });
        }

        const instructions = [
            buildUnattendedInstructions(
                kind,
                capabilitiesOf(tools),
                registry.getCatalog({ omitEmpty: true }),
                isolated
            ),
            buildRuntimeContext()
        ]
            .filter((section): section is string => !!section)
            .join('\n\n');

        const completed: StepResult<ToolSet>[] = [];
        const calls: LanguageModelUsage[] = [];
        const { agent, guard } = unattendedAgent(
            model,
            registry,
            assembly,
            instructions,
            opts.sessionId,
            sandbox,
            hasPending,
            (usage) => {
                calls.push(usage);
            },
            terminal
        );
        const outstanding: unknown[] = [];
        // 未领取属于交付失败。仍需结算已经发生的消耗，并等待取消和终态写入后再释放线程。
        const result = await agent
            .generate({
                prompt,
                abortSignal: opts.abortSignal,
                onToolExecutionStart: opts.onToolStart,
                onStepEnd: (step) => {
                    completed.push(step);
                }
            })
            .catch((err: unknown) => {
                // SDK 在模型返回后、步骤结束前校验必选工具。此处仍须结算被拒绝的文本和该次调用。
                if (!ToolChoiceViolationError.isInstance(err) || !terminal) throw err;
                const total = (key: 'inputTokens' | 'outputTokens' | 'totalTokens') =>
                    calls.every((call) => call[key] != null) ? calls.reduce((n, call) => n + call[key]!, 0) : undefined;
                return {
                    steps: completed,
                    finishReason: 'error',
                    text: err.content.map((p) => (p.type === 'text' ? p.text : '')).join(''),
                    totalUsage: calls.length
                        ? {
                              ...calls[0],
                              inputTokens: total('inputTokens'),
                              outputTokens: total('outputTokens'),
                              totalTokens: total('totalTokens')
                          }
                        : undefined
                };
            })
            .finally(async () => {
                if (!pool) return;
                await pool.interrupt();
                for (const t of pool.pending()) outstanding.push(await t.done);
                pool.dispose();
            });
        const steps = result.steps ?? [];
        const children = steps.flatMap((s) =>
            (s.toolResults ?? []).filter((t) => t.toolName === 'wait_agent').map((t) => t.output)
        );
        children.push(...outstanding);
        const combined = result.totalUsage && reader.merge(result.totalUsage);
        const usage = combined
            ? executionUsage(
                  combined.totalTokens,
                  estimateTurn(config, combined).estimatedCost,
                  steps.reduce((n, s) => n + (s.toolCalls?.length ?? 0), 0),
                  children
              )
            : undefined;
        const receipt = terminal?.take();
        const submission = receipt?.name === 'submit_automation' ? receipt.input : undefined;
        const failed = submission?.status === 'completed' && allBusinessCallsFailed(steps, assembly);
        const reason = submission
            ? submission.status === 'failed' || failed
                ? 'automation_failed'
                : 'stop'
            : terminal && result.finishReason === 'stop'
              ? 'missing_submission'
              : result.finishReason;
        return {
            text: submission?.summary ?? result.text,
            steps: steps.length,
            stopReason: outstanding.length
                ? 'uncollected_agents'
                : submission
                  ? reason
                  : (guard.state.stopReason ?? reason),
            ...(usage ? { usage } : {})
        };
    };
}
