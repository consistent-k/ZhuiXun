import { type ToolSet } from 'ai';

import type { ToolAssembly } from '@/agent/tools/core/assembly';
import { resolveAllowedTools } from '@/agent/tools/core/binding';
import { findSkillMetadata } from '@/agent/tools/skills/skill-lookup';
import type { MCPToolAdapter } from '@/modules/mcp';
import type { SkillRegistry } from '@/modules/skills';
import { createLogger } from '@/platform/logging/index';

import type { HistoryMessage } from './types';

const log = createLogger('Agent');

/** 从 unknown 里安全读一个字符串字段。 */
function readStringField(obj: unknown, key: string): string | undefined {
    if (obj && typeof obj === 'object' && key in obj) {
        const value = (obj as Record<string, unknown>)[key];
        return typeof value === 'string' ? value : undefined;
    }
    return undefined;
}

/**
 * 渐进模式续跑（工具审批后前端重发整段历史）时，历史里已经含有之前经 load_skill 动态加载出来的
 * 技能工具（如 load_skill 后调用的 Bash）。AI SDK 在续跑前会按当前 tools 校验历史里每个 tool part
 * 的 input schema，并执行已批准的工具调用——若此时这些技能工具还没进 tools，就会报
 * "No tool schema found for tool part Bash"。
 *
 * 所以新一轮 agent 一构建，就先按历史里的 load_skill 记录把对应技能工具预挂载进 liveTools，
 * 让续跑校验与执行都能命中。（正常首轮无这些记录，是空操作。）
 *
 * MCP 工具无需在此预挂载：它们始终以 `deferLoading:true` 留在 agent 的 tools 里（schema 恒在），
 * 由 `toolSearch` 托管发现，历史里已完成的 MCP 调用只做 schema 校验、不需要重新"加载"。
 */
export async function seedProgressiveToolsFromHistory(
    messages: HistoryMessage[] | undefined,
    ctx: {
        registry: SkillRegistry;
        isolated?: boolean;
        adapter: MCPToolAdapter;
        shellTools: ToolSet;
        webTools: ToolSet;
        assembly: ToolAssembly;
    }
): Promise<void> {
    if (!messages || messages.length === 0) return;

    const skillIds = new Set<string>();
    for (const msg of messages) {
        for (const part of msg.parts ?? []) {
            if (part?.type === 'tool-load_skill') {
                const skillId = readStringField(part.input, 'skillId');
                // 历史入参可能是仅差大小写 / `_`↔`-` 的写法（load_skill 已容错加载），按同一规则还原规范 id
                if (skillId) skillIds.add(findSkillMetadata(ctx.registry, skillId)?.id ?? skillId);
            }
        }
    }
    if (skillIds.size === 0) return;

    // 预解析技能 allowed-tools 需要 MCP 候选池，取一次复用
    let mcpPool: ToolSet = {};
    try {
        mcpPool = ctx.isolated ? {} : ctx.assembly.trackMcp(await ctx.adapter.getAllTools());
    } catch (error) {
        log.error('预挂载历史工具时加载 MCP 池失败，仅按 shell 解析技能 allowed-tools', { err: error });
    }

    for (const skillId of skillIds) {
        try {
            const skill = await ctx.registry.get(skillId, ...(ctx.isolated ? [true] : []));
            if (!skill) continue;
            let extra: ToolSet = { ...(skill.tools || {}) };
            if (skill.allowedTools && skill.allowedTools.length > 0) {
                const bound = resolveAllowedTools(skill.allowedTools, skill.disallowedTools, {
                    shellTools: ctx.shellTools,
                    webTools: ctx.webTools,
                    mcpTools: mcpPool
                });
                extra = { ...bound, ...extra };
            }
            ctx.assembly.mount('skill', extra);
        } catch (error) {
            log.error('预挂载历史技能工具失败，本轮续跑可能缺该技能工具', { skillId, err: error });
        }
    }
}
