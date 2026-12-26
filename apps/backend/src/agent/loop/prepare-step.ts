/**
 * prepareStep 组合器：轮内压缩、缓存断点、护栏纠偏提示各自是独立的 prepareStep 片段，
 * ToolLoopAgent 只接受一个 prepareStep，这里按顺序依次执行并合并结果。
 *
 * 合并规则：后一个片段看到的是前面片段改写后的 `messages` / `instructions`（链式传递）；
 * 其余字段后者覆盖前者。所有片段都返回 undefined 时整体返回 undefined（走 SDK 默认，不做无谓替换）。
 */
import type { JSONObject } from '@ai-sdk/provider';
import type { Instructions, ModelMessage } from 'ai';

export interface PrepareStepInput {
    messages: ModelMessage[];
    steps: readonly unknown[];
    instructions?: Instructions;
    [key: string]: unknown;
}

export type PrepareStepResultLike = { messages?: ModelMessage[]; instructions?: Instructions; [key: string]: unknown };

export type PrepareStepPart = (
    input: PrepareStepInput
) => PrepareStepResultLike | undefined | Promise<PrepareStepResultLike | undefined>;

/**
 * 组合多个 prepareStep 片段。
 *
 * @param parts 按执行顺序排列的片段；undefined 会被忽略，便于按条件挂载
 */
export function composePrepareStep(...parts: Array<PrepareStepPart | undefined>) {
    const active = parts.filter((p): p is PrepareStepPart => !!p);
    return async (input: PrepareStepInput): Promise<PrepareStepResultLike | undefined> => {
        let current = input;
        let merged: PrepareStepResultLike | undefined;
        for (const part of active) {
            const result = await part(current);
            if (!result) continue;
            merged = { ...merged, ...result };
            current = {
                ...current,
                ...(result.messages ? { messages: result.messages } : {}),
                ...(result.instructions !== undefined ? { instructions: result.instructions } : {})
            };
        }
        return merged;
    };
}

// 快照只在最近一步保留全文。裁剪模型副本，不修改 UI、审计记录或工具协议字段。
export const boundCommandHistory: PrepareStepPart = ({ messages }) => {
    const lastUser = messages.map((m) => m.role).lastIndexOf('user');
    let changed = false;
    const copy = messages.map((message, index): ModelMessage => {
        if (message.role !== 'tool' || index === messages.length - 1) return message;
        const limit = index < lastUser ? 1200 : 4500;
        function clip(text: string) {
            if (text.length <= limit) return text;
            changed = true;
            const tail = Math.floor(limit / 3);
            return (
                text.slice(0, limit - tail) +
                '\n…[历史输出已节选，原始长度 ' +
                text.length +
                ' 字符，必要时定向重查]…\n' +
                text.slice(-tail)
            );
        }
        return {
            ...message,
            content: message.content.map((part) => {
                if (part.type !== 'tool-result' || part.toolName !== 'Bash') return part;
                const out = part.output;
                if (out.type === 'text') return { ...part, output: { ...out, value: clip(out.value) } };
                if (out.type !== 'json' || !out.value || typeof out.value !== 'object' || Array.isArray(out.value))
                    return part;
                const value: JSONObject = { ...(out.value as JSONObject) };
                for (const key of ['stdout', 'stderr'])
                    if (typeof value[key] === 'string') value[key] = clip(value[key]);
                return { ...part, output: { ...out, value } };
            })
        };
    });
    return changed ? { messages: copy } : undefined;
};
