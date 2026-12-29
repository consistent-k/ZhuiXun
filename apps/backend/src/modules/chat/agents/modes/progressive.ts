import { ToolLoopAgent, toolSearch, type ToolSet } from 'ai';

import { capabilitiesOf } from '@/agent/context/capabilities';
import { buildDesktopInstructions } from '@/agent/context/prompts';
import { createModel } from '@/agent/model/provider';
import { WebReader } from '@/agent/tools/builtin/web-reader';
import { ToolAssembly } from '@/agent/tools/core/assembly';
import { SEARCH_TOOLS } from '@/agent/tools/core/tool-names';
import { createSkillCallRepair } from '@/agent/tools/skills/skill-call-repair';
import { createSkillTools } from '@/agent/tools/skills/skill-tools';
import type { ResolvedModel } from '@/config/types';
import { createCliConnectorTools } from '@/modules/connectors';
import { getCheckpointStore } from '@/modules/conversations';
import type { MCPToolDiscovery } from '@/modules/mcp';
import type { MCPToolAdapter } from '@/modules/mcp';
import type { SkillRegistry } from '@/modules/skills';
import { createLogger } from '@/platform/logging/index';
import { buildPrefixedToolName } from '@/platform/tool-naming';

import { asToolApproval, buildToolApproval, bindProjectEditReview, bindActionReview } from '../assembly/approval';
import { desktopDelegation } from '../assembly/delegation';
import { buildChatInstructions, createTurnFlags, loopSettings } from '../assembly/loop-settings';
import { createShellToolsSafely, createWebToolsSafely, desktopTools, skillWorkspaceDir } from '../assembly/tools';
import { seedProgressiveToolsFromHistory } from '../skill-history';
import type { AgentWorkspace, AgentRuntimeOptions, HistoryMessage } from '../types';

const log = createLogger('Agent');

/**
 * 创建渐进式加载 Agent
 * 初始只加载元工具和搜索工具，MCP 工具按需加载
 * 适合工具数量多的场景，可以节省上下文窗口
 */
export async function createProgressiveAgent(
    registry: SkillRegistry,
    modelConfig: ResolvedModel,
    adapter: MCPToolAdapter,
    discovery: MCPToolDiscovery,
    sessionId?: string,
    projectId?: string,
    workspace?: AgentWorkspace,
    priorMessages?: HistoryMessage[],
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

    // 单一「活跃工具集」。关键：streamText 整轮持有这个对象的引用，工具循环每一步都实时
    // 从它读取可调用工具（filterActiveTools / getOwn 都直接读闭包里的同一引用）。因此只要
    // load_skill 对它做 in-place 变更（Object.assign），本轮后续步骤立刻就能看见并调用新加载的
    // 技能工具——不必等到下一轮。
    // （早期实现让 prepareCall 每轮返回一个新的快照对象，导致本轮内加载的工具直到下一轮才可见，
    //  这正是「load_skill 成功、紧接着调 Bash 却 NoSuchTool」的根因。AI SDK 的 prepareCall 只在
    //  每轮 stream/generate 开始时执行一次，不是每个 step 执行；prepareStep 又只能筛 activeTools、
    //  不能新增 tools。所以正确做法是全程复用同一个可变引用。）
    const assembly = new ToolAssembly(runtime?.hooks);
    const liveTools = assembly.tools;

    // 文件检查点记录器（绑定 sessionId + 本轮 turnId）：Write/Edit 改动前快照 pre 状态，供回滚。
    const checkpoint = getCheckpointStore().recorder(sessionId, turnId);
    // shell 工具池：Bash/Read/Write/Edit 本轮不 eager 挂载（保持渐进模式初始工具最少），仅作为
    // load_skill 解析技能 allowed-tools 的候选池——技能声明了才会被注入进 liveTools。
    const shellTools = await createShellToolsSafely(registry, workspace, checkpoint, sessionId, turnId);
    const review =
        runtime?.approvalMode === 'auto-review' ? bindProjectEditReview(shellTools, workspace?.reviewRoot) : undefined;

    // 内置 Web 工具：只读、仅 1 个工具，纳入种子集免 load_skill 直达；
    // 同时作为技能 allowed-tools: WebFetch 的解析候选池。
    const webTools = createWebToolsSafely(
        workspace?.sandbox,
        sessionId,
        (turnFlags.reader ??= new WebReader(modelConfig))
    );

    // 例外：只读检索类 Grep/Glob/LS 是高频基础能力，纳入种子集免 load_skill 直达（见下 Object.assign）。
    const readOnlyShellTools: ToolSet = {};
    for (const name of SEARCH_TOOLS) {
        if (shellTools[name]) readOnlyShellTools[name] = shellTools[name];
    }

    const metaTools = createSkillTools(registry, {
        // 桌面端允许自建/修改技能（与 routed 一致）；写工具本身仍走 toolApproval 审批
        documentsOnly: isolated,
        allowWrite: !isolated,
        onSkillLoaded: (skillTools) => {
            // 注入前包装 PostToolUse hooks；仍对同一 liveTools 引用 in-place 变更（见上方不变量）
            assembly.mount('skill', skillTools);
            if (skillTools.Edit && shellTools.apply_proposal)
                assembly.mount('shell', { apply_proposal: shellTools.apply_proposal });
        },
        // allowed-tools 解析用的候选池：内置 shell + 内置 Web + 全部已注册 MCP 工具（非 deferred 原件）。
        getBindingPools: async () => ({
            shellTools,
            webTools,
            mcpTools: isolated ? {} : assembly.trackMcp(await adapter.getAllTools())
        }),
        getAvailableTools: () => liveTools,
        workspaceDir: skillWorkspaceDir(workspace)
    }) as ToolSet;

    // MCP 业务工具：标 deferLoading:true 全量进 tools（schema 恒在、对模型不可见），由 toolSearch
    // 托管发现——模型 search 命中后 SDK 下一步放进 active。不改 adapter.getAllTools()（routed 模式与
    // allowed-tools 候选池都要非 deferred 原件），只在此处逐个浅拷贝加 deferLoading。
    let deferredMcpTools: ToolSet = {};
    try {
        const rawMcpTools = isolated ? {} : await adapter.getAllTools();
        for (const [name, mcpTool] of Object.entries(rawMcpTools)) {
            deferredMcpTools[name] = { ...mcpTool, deferLoading: true };
        }
    } catch (error) {
        log.error('渐进模式加载 MCP 工具失败，本轮无可发现的 MCP 工具', { err: error });
        deferredMcpTools = {};
    }

    // 工具搜索元工具：custom search 复用现有 MCPToolDiscovery（相关性打分对中文/CJK 更稳），
    // 把其结果映射回带 server 前缀的运行时工具名，并与本轮 eligible 的 deferred 工具取交集返回。
    const searchTool: ToolSet = {
        search: toolSearch({
            maxResults: 10,
            search: async ({ query, tools }) => {
                const eligible = new Set(tools.map((t) => t.name));
                try {
                    const ranked = await discovery.searchTools(query);
                    return ranked
                        .map((t) => buildPrefixedToolName(t.server, t.name))
                        .filter((name) => eligible.has(name));
                } catch (error) {
                    log.error('search 自定义检索失败，本次返回空结果', { query, err: error });
                    return [];
                }
            }
        })
    };

    const commonTools = await desktopTools(turnFlags, runtime, sessionId, projectId, turnId);

    // 种子：元工具 + search + 全部 deferred MCP 工具 + 记忆/交互/任务清单/定时任务 + 只读检索类 shell 工具 + 子智能体工具。
    // 技能工具与 Bash/Write/Edit 不在此 eager 挂载——由 load_skill 按需注入（非 deferred，立即 active）。
    assembly.mount('meta', metaTools);
    assembly.mount('meta', searchTool);
    assembly.mount('mcp', deferredMcpTools);
    assembly.mount('builtin', commonTools);
    assembly.mount('connector', isolated ? {} : await createCliConnectorTools());
    assembly.mount('shell', readOnlyShellTools);
    assembly.mount('web', webTools);
    // 工具审批后续跑时，把历史里经 load_skill 加载过的技能工具先补进 liveTools，
    // 否则 AI SDK 校验历史 tool part 会报 "No tool schema found for tool part ..."。
    // （MCP 工具始终以 deferLoading 留在 tools 里，schema 恒在，无需在此预挂载。）
    await seedProgressiveToolsFromHistory(priorMessages, {
        registry,
        isolated,
        adapter,
        shellTools,
        webTools,
        assembly
    });

    if (liveTools.Edit && shellTools.apply_proposal)
        assembly.mount('shell', { apply_proposal: shellTools.apply_proposal });
    assembly.mount(
        'delegation',
        await desktopDelegation({
            assembly,
            registry,
            sessionId,
            turnId,
            workspace,
            turnFlags,
            runtime,
            shellTools,
            webTools,
            modelConfig
        })
    );
    const toolNames = Object.keys(liveTools);
    log.info('创建 ProgressiveAgent', { toolCount: toolNames.length, tools: toolNames });

    const instructions = buildDesktopInstructions({
        modelName: modelConfig.modelName,
        approvalMode: runtime?.approvalMode,
        mode: 'progressive',
        capabilities: capabilitiesOf(liveTools, { shellTools, webTools }),
        catalog,
        workspace,
        isolated
    });
    const parts = await buildChatInstructions(instructions, { projectId, sessionId, latestUserText, personaId });
    const settings = loopSettings(modelConfig, parts, effectiveRuntime, liveTools, assembly);

    return new ToolLoopAgent({
        model,
        instructions: settings.instructions,
        // 全程复用 liveTools 这个可变引用：load_skill 会向其中 in-place 加入技能工具，streamText 每步都读
        // 同一引用，本轮内即时可见。prepareCall 每轮返回的仍是同一个 liveTools，不再返回新快照
        // （返回新对象会让本轮加载的工具直到下一轮才生效）。MCP 工具则以 deferLoading 常驻其中，
        // 由 tools 里的 search（toolSearch）托管发现。
        tools: liveTools,
        repairToolCall: createSkillCallRepair(registry),
        prepareCall: ({ options: _options, ...rest }) => ({ ...rest, tools: liveTools }),
        // prepareStep 与 prepareCall 并存，职责不同——prepareCall 每轮换 tools，prepareStep 每步做
        // 轮内压缩（超阈时裁历史推理/较早工具产出）、缓存断点与护栏纠偏提示。
        prepareStep: settings.prepareStep,
        stopWhen: settings.stopWhen,
        maxRetries: settings.maxRetries,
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
