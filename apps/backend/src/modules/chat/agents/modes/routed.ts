import { ToolLoopAgent, type ToolSet } from 'ai';

import { capabilitiesOf } from '@/agent/context/capabilities';
import { buildDesktopInstructions } from '@/agent/context/prompts';
import { createModel } from '@/agent/model/provider';
import { ToolAssembly } from '@/agent/tools/core/assembly';
import { createSubagentTools } from '@/agent/tools/delegation/subagent-tools';
import { createSkillCallRepair } from '@/agent/tools/skills/skill-call-repair';
import { createSkillTools } from '@/agent/tools/skills/skill-tools';
import type { ResolvedModel } from '@/config/types';
import { createCliConnectorTools } from '@/modules/connectors';
import { getCheckpointStore } from '@/modules/conversations';
import { delegationOptions } from '@/modules/delegation';
import type { MCPToolAdapter } from '@/modules/mcp';
import type { SkillRegistry } from '@/modules/skills';
import { createLogger } from '@/platform/logging/index';

import { asToolApproval, buildToolApproval, bindProjectEditReview, bindActionReview } from '../assembly/approval';
import { buildChatInstructions, createTurnFlags, loopSettings } from '../assembly/loop-settings';
import {
    createShellToolsSafely,
    createWebToolsSafely,
    delegatedShell,
    desktopTools,
    skillWorkspaceDir
} from '../assembly/tools';
import type { AgentWorkspace, AgentRuntimeOptions } from '../types';

const log = createLogger('Agent');

export async function createRoutedAgent(
    registry: SkillRegistry,
    modelConfig: ResolvedModel,
    adapter?: MCPToolAdapter,
    sessionId?: string,
    projectId?: string,
    skillPreset?: string[],
    workspace?: AgentWorkspace,
    latestUserText?: string,
    turnId?: string,
    personaId?: string,
    runtime?: AgentRuntimeOptions
): Promise<ToolLoopAgent> {
    const model = createModel(modelConfig);
    // 单轮可变标记：CronCreate 成功后置位，prepareStep 据此收走后续 step 的工具。
    const turnFlags = runtime?.turnFlags ?? createTurnFlags();
    const isolated = !!workspace?.sandbox && workspace.sandbox.mode !== 'host';
    const effectiveRuntime: AgentRuntimeOptions = { ...runtime, turnFlags };
    const catalog = registry.getCatalog({ omitEmpty: true });
    // 桌面端允许自建/修改技能：走 registry 的用户技能通道，不依赖 shell cwd（见 skill-tools 注释）
    const metaTools = createSkillTools(registry, {
        documentsOnly: isolated,
        allowWrite: !isolated,
        getAvailableTools: () => mergedTools,
        workspaceDir: skillWorkspaceDir(workspace)
    }) as ToolSet;

    // 项目技能集：限定后只挂载 preset 内技能的工具（catalog 仍展示全部，模型可 load_skill 拉取其余）
    const presetSet = skillPreset && skillPreset.length > 0 ? new Set(skillPreset) : null;
    const allSkills = isolated ? [] : (await registry.loadEnabled()).filter((s) => !presetSet || presetSet.has(s.id));
    const skillTools: ToolSet = {};
    for (const skill of allSkills) {
        if (skill.tools) {
            Object.assign(skillTools, skill.tools);
        }
    }

    // 合并工具：元工具 + 记忆工具（开启时）+ 交互工具 + 任务清单工具 + 技能工具
    const commonTools = await desktopTools(turnFlags, runtime, sessionId, projectId, turnId);
    const assembly = new ToolAssembly(runtime?.hooks);
    const mergedTools = assembly.tools;
    assembly.mount('meta', metaTools);
    assembly.mount('builtin', commonTools);
    assembly.mount('skill', skillTools);
    assembly.mount('connector', isolated ? {} : await createCliConnectorTools());
    // 本地 shell 工具（Bash/Read/Write）。放在技能工具之后、MCP 之前：
    // 保持 MCP「后展开者覆盖」的既有语义不变，同时让 shell 名字先占位。
    // 文件检查点记录器（绑定 sessionId + 本轮 turnId）：Write/Edit 改动前快照 pre 状态，供回滚。
    const checkpoint = getCheckpointStore().recorder(sessionId, turnId);
    const shellTools = await createShellToolsSafely(registry, workspace, checkpoint, sessionId, turnId);
    const review =
        runtime?.approvalMode === 'auto-review' ? bindProjectEditReview(shellTools, workspace?.reviewRoot) : undefined;
    const shellToolNames = Object.keys(shellTools);
    assembly.mount('shell', shellTools);
    if (shellToolNames.length > 0) {
        log.info('已挂载本地 shell 工具', { tools: shellToolNames });
    }

    // 内置 Web 工具（本期 WebFetch）。放在 shell 之后、MCP 之前，保持 MCP 覆盖语义不变。
    const webTools = createWebToolsSafely(workspace?.sandbox);
    const webToolNames = Object.keys(webTools);
    assembly.mount('web', webTools);
    if (webToolNames.length > 0) {
        log.info('已挂载内置 Web 工具', { tools: webToolNames });
    }

    // worker 依据子任务 Read 生成提案，仅由父轮次的 Edit 应用。
    const childTools = await delegatedShell(registry, workspace);
    // 子 Agent（Task）：派发只读规划、调研、复核和撰稿任务
    // （Read/Grep/Glob/LS）。子任务中间步骤不进主上下文，仅回传结论；深度=1（子 agent 不再获得 Task）。
    assembly.mount(
        'delegation',
        createSubagentTools({
            canPropose: () =>
                workspace?.sandbox?.mode !== 'readonly' &&
                !!sessionId &&
                !!childTools.Read &&
                !!shellTools.Edit &&
                !!mergedTools.Edit,
            ...(await delegationOptions()),
            registry,
            modelConfig,
            shellTools: childTools,
            sessionId,
            // 子 agent 无确认 UI：同一套策略，ask 与需确认的调用一律拒绝
            toolApproval: buildToolApproval(sessionId, workspace, { hasUi: false, hooks: runtime?.hooks })
        })
    );

    // 自动加载所有已连接 MCP 服务器的工具
    let allMCPTools: ToolSet = {};
    let mcpToolNames: string[] = [];
    let mcpFailed = false;
    if (adapter && !isolated) {
        try {
            allMCPTools = await adapter.getAllTools();
            mcpToolNames = Object.keys(allMCPTools);
            log.info('自动加载 MCP 工具', { count: mcpToolNames.length, tools: mcpToolNames });
        } catch (error) {
            mcpFailed = true;
            log.error('加载 MCP 工具失败', { err: error });
        }
    }

    assembly.mount('mcp', allMCPTools);
    const toolNames = Object.keys(mergedTools);
    log.info('创建 RoutedAgent', { toolCount: toolNames.length, tools: toolNames });

    // 从最终工具集派生提示，不能把候选工具、失败详情或技能元数据当成本轮已授权能力。
    const instructions = buildDesktopInstructions({
        mode: 'routed',
        capabilities: capabilitiesOf(mergedTools),
        catalog,
        workspace,
        isolated,
        skillNames: assembly.names('skill'),
        mcpNames: mcpToolNames,
        mcpFailed
    });
    const parts = await buildChatInstructions(instructions, { projectId, sessionId, latestUserText, personaId });

    return new ToolLoopAgent({
        model,
        tools: mergedTools,
        repairToolCall: createSkillCallRepair(registry),
        // 指令（含缓存断点）/ 护栏 stopWhen / prepareStep（轮内压缩 + 缓存 + 纠偏）/ 重试次数
        ...loopSettings(modelConfig, parts, effectiveRuntime, mergedTools),
        // 声明式策略 → hooks → broker（Bash/Write/Edit 记忆与信任项目；危险模式下仅 deny 规则仍生效）
        toolApproval: asToolApproval(
            buildToolApproval(sessionId, workspace, {
                assembly,
                trace: runtime?.trace,
                mcpToolNames: assembly.mcpNames,
                hooks: runtime?.hooks,
                approvalMode: runtime?.approvalMode,
                review,
                reviewAction: bindActionReview(model, workspace, runtime)
            })
        )
    });
}
