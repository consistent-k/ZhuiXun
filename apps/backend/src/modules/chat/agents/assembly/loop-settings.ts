import { type PrepareStepFunction, type ToolSet } from 'ai';

import { createStepCompactor } from '@/agent/compaction';
import { instructionBudget } from '@/agent/compaction/budget';
import { buildInstructionParts, type InstructionParts } from '@/agent/context/builder';
import { createLoopGuard, type LoopGuard } from '@/agent/loop/guard';
import { boundCommandHistory, citationGaps, composePrepareStep, type PrepareStepPart } from '@/agent/loop/prepare-step';
import { markLastMessageForCache, toInstructions, usesExplicitPromptCache } from '@/agent/model/provider';
import type { ToolAssembly } from '@/agent/tools/core/assembly';
import { submissions } from '@/agent/tools/core/submission';
import { delegationNotice } from '@/agent/tools/delegation/threads';
import { reasoningLevels } from '@/config/reasoning';
import { getAppSettings } from '@/config/settings-store';
import type { ResolvedModel } from '@/config/types';
import type { AgentRuntimeOptions, TurnFlags } from '@/modules/chat/agents/types';
import { createChatSections } from '@/modules/chat/context';
import { createLogger } from '@/platform/logging/index';

const log = createLogger('Agent');

/**
 * 组合动态上下文：基础指令 + 项目/记忆/运行时/任务清单。
 * 各段定义在 `modules/chat/context.ts`，agent 层只提供有序拼装器。
 */
export async function buildChatInstructions(
    base: string,
    opts: { projectId?: string; sessionId?: string; latestUserText?: string }
): Promise<InstructionParts> {
    return buildInstructionParts(base, createChatSections(), opts, (section, error) => {
        log.error('上下文段注入失败，本轮跳过', { section: section.id, err: error });
    });
}

export function createTurnFlags(): TurnFlags {
    return { automationCreated: false };
}

/** 按应用设置新建护栏（步数上限 / 重复阈值已在 config 层 clamp）。 */
export function createTurnLoopGuard(): LoopGuard {
    const prefs = getAppSettings();
    return createLoopGuard({ maxSteps: prefs.maxAgentSteps, repeatLimit: prefs.repeatErrorLimit });
}

/**
 * 主对话 agent 共用的循环控制与模型调用参数：
 * - stopWhen：显式护栏（不再依赖 AI SDK 隐式默认 isStepCount(20) 的静默截停）；
 * - prepareStep：轮内压缩 → 缓存断点（Anthropic）→ 护栏纠偏提示，依次合并；
 * - maxRetries：请求建立阶段的自动重试次数；
 * - instructions：Anthropic 下为带缓存断点的系统消息数组，其余 provider 为字符串。
 */
export function loopSettings(
    modelConfig: ResolvedModel,
    parts: InstructionParts,
    runtime?: AgentRuntimeOptions,
    tools: ToolSet = {},
    assembly?: ToolAssembly
) {
    const flags = runtime?.turnFlags;
    const reasoning = runtime?.reasoning ?? modelConfig.reasoning?.default;
    const goal =
        runtime?.goalExecutionId && flags && assembly
            ? submissions(['submit_goal'], (r) => {
                  if (r.name === 'submit_goal') flags.goalSubmission = r.input;
              })
            : undefined;
    if (goal) assembly?.mount('submission', goal.tools);
    const control = (name: string) =>
        assembly?.source(name) === 'delegation' && !!assembly.original(name) && tools[name] === assembly.tools[name];
    const prefs = getAppSettings();
    const guard = runtime?.loopGuard ?? createTurnLoopGuard();
    const caching = usesExplicitPromptCache(modelConfig.kind, prefs.promptCaching);
    // 建立定时任务后先收齐子任务，再仅允许自驱提交结论或普通对话输出文本。
    const automationLock: PrepareStepPart = () => {
        if (!runtime?.turnFlags?.automationCreated) return undefined;
        if (runtime.turnFlags.childStatus?.().length && control('wait_agent'))
            return {
                activeTools: ['wait_agent', 'stop_agent', 'send_message'].filter(control),
                toolChoice: 'required'
            };
        return goal
            ? { activeTools: ['submit_goal'], toolChoice: 'required' }
            : { activeTools: [], toolChoice: 'none' };
    };
    const budget = instructionBudget(parts, tools);
    const compact: PrepareStepPart = async (input) => {
        if (!getAppSettings().autoCompactEnabled) return;
        const overhead = await budget(runtime?.turnFlags?.automationCreated);
        const apply = createStepCompactor(modelConfig, overhead, runtime?.trace) as unknown as PrepareStepPart;
        return apply(input);
    };
    const prepareStep = composePrepareStep(
        () => {
            if (runtime?.turnFlags) delete runtime.turnFlags.planAction;
            return undefined;
        },
        boundCommandHistory,
        ({ messages }) => {
            const gaps = citationGaps(messages);
            if (gaps.length)
                return {
                    messages: [
                        ...messages,
                        delegationNotice(
                            '刚写入的 Markdown 中，按首次出现去重后的第 ' +
                                gaps.slice(0, 12).join('、') +
                                ' 个链接没有匹配到本轮 WebFetch 或助手已读来源。交付前核对关键主张与原文，其他渠道已核实的无需重抓，无法验证请标注。'
                        )
                    ]
                };
        },
        compact,
        caching ? (markLastMessageForCache as unknown as PrepareStepPart) : undefined,
        guard.prepareStep as unknown as PrepareStepPart,
        ({ messages }) => {
            const pending = runtime?.turnFlags?.childStatus?.();
            if (!pending?.length || !control('wait_agent')) return;
            return {
                toolChoice: 'required',
                messages: [
                    ...messages,
                    delegationNotice(
                        '[运行状态] 用户要求取消或补充指令时，下一步先调用 stop_agent 或 send_message，不要先等待。之后用 wait_agent({all:true}) 一次领取全部未收结果，不要轮询 list_agents。' +
                            JSON.stringify(pending)
                    )
                ]
            };
        },
        automationLock
    ) as unknown as PrepareStepFunction<ToolSet>;
    return {
        // 会话模型或默认模型可能已在别处切换，始终按本轮实际端点复核。
        ...(reasoning && reasoningLevels(modelConfig, modelConfig.modelName, modelConfig.reasoning).includes(reasoning)
            ? { reasoning }
            : {}),
        instructions: toInstructions(parts, modelConfig.kind, prefs.promptCaching),
        stopWhen: goal ? [goal.stop, ...guard.stopWhen] : guard.stopWhen,
        prepareStep,
        maxRetries: prefs.modelMaxRetries
    };
}
