import type { ToolSet } from 'ai';

import type { ToolAssembly } from '@/agent/tools/core/assembly';
import { SHELL_TOOL_NAMES, WEB_TOOL_NAMES } from '@/agent/tools/core/tool-names';
import { createSubagentTools } from '@/agent/tools/delegation/subagent-tools';
import { getWebSettings } from '@/config/settings-store';
import type { ResolvedModel } from '@/config/types';
import { delegationOptions } from '@/modules/delegation';
import type { SkillRegistry } from '@/modules/skills';

import type { AgentRuntimeOptions, AgentWorkspace, TurnFlags } from '../types';

import { buildToolApproval } from './approval';
import { claimPlanStep } from './plan-step';
import { delegatedShell } from './tools';

// 同名 MCP 工具不能借用内置工具的权限，尤其不能被当作只读工具。
const reservedNames = new Set([
    '__proto__',
    'constructor',
    'prototype',
    'load_skill',
    'list_skills',
    ...SHELL_TOOL_NAMES,
    ...WEB_TOOL_NAMES
]);

// 每次委派重新与父会话当前工具取交集，保留渐进加载和原有的权限、检查点、工作区语义。
export async function desktopDelegation({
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
}: {
    assembly: ToolAssembly;
    registry: SkillRegistry;
    sessionId?: string;
    turnId?: string;
    workspace?: AgentWorkspace;
    turnFlags: TurnFlags;
    runtime?: AgentRuntimeOptions;
    shellTools: ToolSet;
    webTools: ToolSet;
    modelConfig: ResolvedModel;
}) {
    const delegation = await delegationOptions(false, sessionId);
    const scope = JSON.stringify([
        workspace?.primaryDir,
        workspace?.temporaryDir,
        workspace?.additionalDirs?.slice().sort(),
        workspace?.sandbox,
        modelConfig.modelName,
        modelConfig.baseURL,
        runtime?.background
    ]);

    turnFlags.interruptChildren = () => delegation.pool.interrupt();
    turnFlags.childStatus = () => delegation.pool.status();
    // 子任务没有审批界面。沙盒要求逐页批准且无允许域名时，只有主会话能实际取证。
    const web = getWebSettings();
    const childWeb =
        ((!!webTools.WebFetch && assembly.source('WebFetch') === 'web') ||
            (!!webTools.WebSearch && assembly.source('WebSearch') === 'web')) &&
        web.requireApproval !== 'always' &&
        (workspace?.sandbox?.network !== 'ask' || web.allowedHosts.length > 0);
    const childTools = await delegatedShell(registry, workspace);
    return createSubagentTools({
        canPropose: () =>
            workspace?.sandbox?.mode !== 'readonly' &&
            !!sessionId &&
            !!childTools.Read &&
            !!shellTools.apply_proposal &&
            assembly.original('apply_proposal') === shellTools.apply_proposal,
        ...delegation,
        startRun: async (row, controller) => {
            if (!row.taskId && !row.independent) {
                const issue = claimPlanStep(turnFlags, 'unlinked');
                if (issue) return issue;
            }
            return delegation.startRun(row, controller);
        },
        onProgress: runtime?.onAgentProgress,
        hooks: runtime?.hooks,
        scope,
        turnId,
        cwd: workspace?.primaryDir ?? workspace?.temporaryDir,
        continuing: !!runtime?.continuing,
        goalExecutionId: runtime?.goalExecutionId,
        childWeb,
        extraTools: () => {
            const selected: ToolSet = {};
            if (childWeb) {
                if (webTools.WebFetch && assembly.source('WebFetch') === 'web') selected.WebFetch = webTools.WebFetch;
                if (webTools.WebSearch && assembly.source('WebSearch') === 'web')
                    selected.WebSearch = webTools.WebSearch;
            }
            if (!runtime?.background && sessionId && turnId) {
                for (const name of ['Bash', 'Write', 'Edit', ...assembly.mcpNames]) {
                    if (
                        workspace?.sandbox?.mode === 'workspace' &&
                        ['Bash', 'Write', 'Edit'].includes(name) &&
                        shellTools[name] &&
                        assembly.original(name) === shellTools[name] &&
                        !assembly.mcpNames.has(name)
                    )
                        selected[name] = shellTools[name];
                    if (
                        assembly.source(name) === 'mcp' &&
                        assembly.mcpNames.has(name) &&
                        !reservedNames.has(name) &&
                        !assembly.tools[name]?.deferLoading &&
                        assembly.tools[name]?.execute
                    )
                        selected[name] = assembly.original(name)!;
                }
            }
            return selected;
        },
        registry,
        modelConfig,
        shellTools: childTools,
        sessionId,
        toolApproval: buildToolApproval(sessionId, workspace, {
            hasUi: false,
            hooks: runtime?.hooks,
            mcpToolNames: assembly.mcpNames
        })
    });
}
