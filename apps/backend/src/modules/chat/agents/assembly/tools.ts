import { type ToolSet } from 'ai';

import { createAutomationTools } from '@/agent/tools/builtin/automation-tools';
import { createGoalTools } from '@/agent/tools/builtin/goal-tools';
import { createInteractionTools } from '@/agent/tools/builtin/interaction-tools';
import { createJobTools } from '@/agent/tools/builtin/job-tools';
import { createMemoryTools } from '@/agent/tools/builtin/memory-tools';
import { createTaskTools } from '@/agent/tools/builtin/task-tools';
import type { WebReader } from '@/agent/tools/builtin/web-reader';
import { searchTools } from '@/agent/tools/builtin/web-search';
import { createWebTools } from '@/agent/tools/builtin/web-tools';
import { createShellTools } from '@/agent/tools/shell/shell-tools';
import { getMemorySettings, getWebSettings } from '@/config/settings-store';
import { WORKSPACE_DIR } from '@/config/shell';
import { getAutomationService } from '@/modules/automation';
import type { AgentWorkspace, AgentRuntimeOptions, TurnFlags } from '@/modules/chat/agents/types';
import { type CheckpointRecorder } from '@/modules/conversations';
import { updatePlan, proposalHandler } from '@/modules/delegation';
import { getGoalService } from '@/modules/goal';
import { getJobService } from '@/modules/jobs';
import { getMemoryStore, resolveMemoryRoot, type RecallLayer } from '@/modules/memory';
import { getPolicyEngine } from '@/modules/permission';
import type { SkillRegistry } from '@/modules/skills';
import { getTaskStore } from '@/modules/tasks';
import { artifactWriteRecorder, createWorkspaceTools, retrievalTools } from '@/modules/workspace';
import { createLogger } from '@/platform/logging/index';
import type { SandboxPolicy } from '@/platform/sandbox';

import { claimPlanStep } from './plan-step';

const log = createLogger('Agent');

/** 记忆开启时才挂载记忆工具（read_memory / write_memory / delete_memory），关闭则不提供 */
export async function memoryTools(ctx: { projectId?: string; sessionId?: string }): Promise<ToolSet> {
    if (!getMemorySettings().enabled) return {};
    // agent 层不直接取 memory 单例：装配点按作用域解析根目录后注入。
    const deps = {
        storeOf: (scope: RecallLayer['scope']) => getMemoryStore(resolveMemoryRoot(scope, ctx.projectId))
    };
    return createMemoryTools(deps, ctx) as ToolSet;
}

/**
 * 创建本地 shell 工具，失败时降级为空集。
 *
 * 与 MCP 工具加载失败的处理保持一致：shell 无法启动（如 Windows、临时目录不可写）
 * 不应导致整轮对话中断，仅本轮模型没有 Bash/Read/Write 可用。
 */
export async function createShellToolsSafely(
    registry: SkillRegistry,
    workspace?: AgentWorkspace,
    checkpoint?: CheckpointRecorder,
    sessionId?: string,
    turnId?: string
): Promise<ToolSet> {
    try {
        // 默认工作区模式下，只把「启用」技能的文档与脚本等资源 seed 进 workspace，并清理停用技能的残留目录：
        // 否则停用技能会经 "Available files" 清单 / workspace `ls` 泄漏给模型，被当成可用技能。
        const { enabled, disabled } = registry.getUserSkillDirNames();
        return await createShellTools(registry.getSkillsDir(), {
            sandbox: workspace?.sandbox,
            delegated: workspace?.delegated,
            scratchDir: workspace?.temporaryDir ?? workspace?.scratchDir,
            primaryDir: workspace?.primaryDir,
            temporaryDir: workspace?.temporaryDir,
            additionalDirs: workspace?.additionalDirs,
            warnings: workspace && !workspace.delegated ? (workspace.warnings ??= []) : undefined,
            enabledSkillDirs: enabled,
            disabledSkillDirs: disabled,
            checkpoint,
            recordAfterWrite: artifactWriteRecorder(sessionId, turnId),
            applyProposal: sessionId ? proposalHandler(sessionId) : undefined,
            // Read-deny 规则下推为 rg 排除 glob：目录检索不能绕过单文件 deny（路径本身由审批管线拦截）
            grepExcludeGlobs: await getPolicyEngine().grepExcludeGlobs(),
            canRead: await getPolicyEngine().readFilter({
                cwd: workspace?.primaryDir ?? workspace?.temporaryDir ?? WORKSPACE_DIR
            })
        });
    } catch (error) {
        if (workspace && !workspace.delegated)
            (workspace.warnings ??= []).push('文件和命令工具不可用，请检查工作目录是否受保护、相互包含或不可访问。');
        log.error('创建 shell 工具失败，本轮不提供 Bash/Read/Write', { err: error });
        return {};
    }
}

// 完全访问仅授权给前台父轮次。子任务重新构造受限工具，失败时保持空集。
export async function delegatedShell(registry: SkillRegistry, workspace: AgentWorkspace | undefined) {
    if (!workspace?.sandbox) return {};
    return createShellToolsSafely(registry, {
        ...workspace,
        delegated: true,
        sandbox: { mode: 'readonly', network: 'deny' }
    });
}

/** 默认工作区模式下技能副本所在目录（与 createShellTools 的 cwd 一致）；项目模式不 seed 技能，返回 undefined。 */
export function skillWorkspaceDir(workspace?: AgentWorkspace): string | undefined {
    return workspace?.primaryDir ? undefined : (workspace?.temporaryDir ?? WORKSPACE_DIR);
}

export function createWebToolsSafely(policy?: SandboxPolicy, sessionId?: string, reader?: WebReader): ToolSet {
    if (policy?.network === 'deny') return {};
    try {
        const settings = getWebSettings();
        if (!settings.enabled) return {};
        if (!settings.fetchEnabled) return searchTools(sessionId);
        return createWebTools(policy?.network === 'ask', sessionId, reader);
    } catch (error) {
        log.error('创建 Web 工具失败，本轮不提供 WebFetch', { err: error });
        return {};
    }
}

/** 后台任务工具：服务未初始化（如场景测试/降级启动）时不给工具，不影响对话。 */
function jobToolsSafely(sessionId?: string): ToolSet {
    try {
        return createJobTools(getJobService(), sessionId) as ToolSet;
    } catch {
        return {};
    }
}

/** 自驱循环工具：同上，服务未初始化时跳过。 */
function goalToolsSafely(sessionId?: string): ToolSet {
    try {
        return createGoalTools(getGoalService(), sessionId) as ToolSet;
    } catch {
        return {};
    }
}

export async function desktopTools(
    turnFlags: TurnFlags,
    runtime?: AgentRuntimeOptions,
    sessionId?: string,
    projectId?: string,
    turnId?: string
): Promise<ToolSet> {
    const memTools = await memoryTools({ projectId, sessionId });
    const interactionTools = createInteractionTools() as ToolSet;
    const taskTools = createTaskTools(getTaskStore(), sessionId, updatePlan, () =>
        claimPlanStep(turnFlags, 'create')
    ) as ToolSet;
    const automationTools = createAutomationTools(getAutomationService(), sessionId, {
        onCreated: () => {
            turnFlags.automationCreated = true;
        }
    }) as ToolSet;
    const jobTools = jobToolsSafely(sessionId);
    const goalTools = runtime?.background ? {} : goalToolsSafely(sessionId);

    return {
        ...memTools,
        ...interactionTools,
        ...taskTools,
        ...createWorkspaceTools(sessionId, turnId),
        ...(sessionId && turnId && !runtime?.background ? retrievalTools(projectId) : {}),
        ...automationTools,
        ...jobTools,
        ...goalTools
    };
}
