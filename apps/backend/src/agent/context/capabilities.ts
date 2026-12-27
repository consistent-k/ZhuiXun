import type { ToolSet } from 'ai';

import { BINDABLE_TOOLS, SHELL_TOOL_NAMES, WEB_TOOL_NAMES } from '@/agent/tools/core/tool-names';

/** 仅描述工具挂载状态。审批、命令范围与沙盒限制仍由执行层判断。 */
export interface AgentCapabilities {
    active: ReadonlySet<string>;
    deferred: ReadonlySet<string>;
    bindable: readonly string[];
}

// 渐进模式 load_skill 和审批续跑会原地修改同一 ToolSet，需在注入后重新取快照。
export function capabilitiesOf(tools: ToolSet, pools?: { shellTools: ToolSet; webTools: ToolSet }): AgentCapabilities {
    const active = new Set<string>();
    const deferred = new Set<string>();
    for (const [name, tool] of Object.entries(tools)) {
        if (tool) (tool.deferLoading ? deferred : active).add(name);
    }
    const bindable =
        pools && active.has('load_skill')
            ? BINDABLE_TOOLS.filter((name) => !active.has(name) && (pools.shellTools[name] || pools.webTools[name]))
            : [];
    return { active, deferred, bindable };
}

export function runtimeToolNames({ active }: AgentCapabilities) {
    return [...SHELL_TOOL_NAMES, ...WEB_TOOL_NAMES].filter((name) => active.has(name));
}
