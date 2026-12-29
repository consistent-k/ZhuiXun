import type { ToolSet } from 'ai';

import { wrapToolsWithHooks, type ToolHookRunner } from './hook-wrapper';
import { submissionNames } from './submission';
import { DELEGATION_NAMES } from './tool-names';

export type ToolSource =
    'submission' | 'meta' | 'builtin' | 'skill' | 'connector' | 'shell' | 'web' | 'delegation' | 'mcp';

// 保持 SDK 持有的引用不变。来源表示最后一次挂载路径，不能据此放宽审批规则。
export class ToolAssembly {
    readonly tools: ToolSet = {};
    private readonly originals = new Map<string, ToolSet[string]>();
    original(name: string) {
        return this.originals.get(name);
    }
    private readonly sources = new Map<string, ToolSource>();
    readonly mcpNames = new Set<string>();
    constructor(private readonly hooks?: ToolHookRunner) {}
    // MCP 在启动后异步连接，技能解析和历史恢复拿到的池可能比初始目录更新。
    trackMcp(pool: ToolSet) {
        for (const name of Object.keys(pool))
            if (!DELEGATION_NAMES.has(name) && !submissionNames.has(name)) this.mcpNames.add(name);
        return pool;
    }
    mount(source: ToolSource, group: ToolSet) {
        const wrapped = wrapToolsWithHooks(group, this.hooks);
        for (const [name, tool] of Object.entries(wrapped)) {
            if (submissionNames.has(name) && source !== 'submission') continue;
            if (name === 'apply_proposal' && source !== 'shell') continue;
            if (DELEGATION_NAMES.has(name) && source !== 'delegation') continue;
            Object.defineProperty(this.tools, name, {
                value: tool,
                writable: source !== 'delegation' && source !== 'submission',
                enumerable: true,
                configurable: source !== 'delegation' && source !== 'submission'
            });
            this.originals.set(name, group[name]);
            this.sources.set(name, source);
            // 同名覆盖仍保留 MCP 策略，避免技能注入导致既有约束失效。
            if (source === 'mcp') this.mcpNames.add(name);
        }
    }
    source(name: string) {
        return this.sources.get(name);
    }
    names(source: ToolSource) {
        return [...this.sources.keys()].filter((name) => this.source(name) === source);
    }
}
