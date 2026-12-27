import { asSchema, type ToolSet } from 'ai';

import type { InstructionParts } from '@/agent/context/builder';

import { estimateTokens } from './token-estimate';

// 每轮按工具实例缓存 schema 估算。逐步读取同一工具表，覆盖 load_skill 后新增或替换的实现。
// deferred 工具未必发给模型，避免按整个 MCP 目录提前裁掉历史。实际消耗由上一步 usage 补充。
export function instructionBudget(parts: InstructionParts, tools: ToolSet) {
    const stable = estimateTokens(parts.stable),
        volatile = estimateTokens(parts.volatile);
    const cache = new WeakMap<object, number>();
    return async (locked = false) => {
        let tokens = 0;
        if (!locked)
            for (const [name, tool] of Object.entries(tools)) {
                if (tool.deferLoading) continue;
                let cost = cache.get(tool);
                if (cost === undefined) {
                    cost = estimateTokens(typeof tool.description === 'string' ? tool.description : '');
                    try {
                        cost += estimateTokens(JSON.stringify(await asSchema(tool.inputSchema).jsonSchema));
                    } catch {
                        /* 部分 provider 工具没有可导出的 schema。 */
                    }
                    cache.set(tool, cost);
                }
                tokens += estimateTokens(name) + cost;
            }
        return { stable, volatile, tools: tokens };
    };
}
