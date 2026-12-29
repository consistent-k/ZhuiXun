/**
 * prepareStep 组合器：轮内压缩、缓存断点、护栏纠偏提示各自是独立的 prepareStep 片段，
 * ToolLoopAgent 只接受一个 prepareStep，这里按顺序依次执行并合并结果。
 *
 * 合并规则：后一个片段看到的是前面片段改写后的 `messages` / `instructions`（链式传递）；
 * 其余字段后者覆盖前者。所有片段都返回 undefined 时整体返回 undefined（走 SDK 默认，不做无谓替换）。
 */
import type { JSONObject } from '@ai-sdk/provider';
import type { Instructions, ModelMessage } from 'ai';

import { canonicalWebUrl } from '@/platform/web/canonical';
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
    const bounded = boundHistory(messages);
    return bounded === messages ? undefined : { messages: bounded };
};
export function boundHistory(messages: ModelMessage[]) {
    const lastUser = messages.map((m) => m.role).lastIndexOf('user');
    let changed = false;
    const copy = messages.map((message, index): ModelMessage => {
        if (message.role !== 'tool') return message;
        const latest = index === messages.length - 1;
        const pages = message.content.filter(
            (p) => p.type === 'tool-result' && ['WebFetch', 'WebSearch'].includes(p.toolName)
        ).length;
        if (latest && !pages) return message;
        function clip(text: string, limit: number) {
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
                if (part.type !== 'tool-result') return part;
                const web = part.toolName === 'WebFetch' || part.toolName === 'WebSearch';
                const skill = part.toolName === 'load_skill';
                // 仅节选此前轮次的文件读取，当前编辑所需原文与提案字段保持完整。
                const oldFile = index < lastUser && ['Read', 'Grep', 'LS', 'Glob'].includes(part.toolName);
                if (!web && !oldFile && (latest || (!skill && part.toolName !== 'Bash'))) return part;
                // 同一步多页并行按批分摊，旧步骤只保留可回查摘要。技能首读保留当前页全文。
                const limit = web
                    ? Math.max(0, Math.floor((latest ? 12000 : 2400) / pages))
                    : index < lastUser
                      ? 1200
                      : skill
                        ? 2400
                        : 4500;
                const out = part.output;
                if (out.type === 'text') return { ...part, output: { ...out, value: clip(out.value, limit) } };
                if (out.type !== 'json' || !out.value || typeof out.value !== 'object' || Array.isArray(out.value))
                    return part;
                const value: JSONObject = { ...(out.value as JSONObject) };
                if (oldFile)
                    for (const key of ['files', 'entries']) {
                        const items = value[key];
                        if (Array.isArray(items) && items.length > 24) {
                            value[key] = items.slice(0, 24);
                            value.truncated = true;
                            changed = true;
                        }
                    }
                if (web) {
                    // 原文游标按实际保留的前缀推进。摘要与引文不是原文连续切片，不能据此改写游标。
                    let remaining = limit;
                    const take = (key: string, max = remaining) => {
                        const text = value[key];
                        if (typeof text !== 'string') return;
                        const n = Math.min(remaining, max, text.length);
                        if (n < text.length) {
                            changed = true;
                            value.truncated = true;
                            value[key] = text.slice(0, n);
                            if (key === 'content' && typeof value.offset === 'number' && !value.evidence)
                                value.nextOffset = value.offset + n;
                        }
                        remaining -= n;
                    };
                    // URL 不得截成另一个可点击地址；放不下则标注省略。
                    for (const k of ['url', 'finalUrl']) {
                        const url = value[k];
                        if (typeof url !== 'string') continue;
                        if (url.length > limit / 5) {
                            delete value[k];
                            changed = true;
                            value.truncated = true;
                            value.urlOmitted = true;
                        } else remaining -= url.length;
                    }
                    take('title', Math.min(512, Math.floor(limit / 8)));
                    take('answer', Math.floor(limit / 3));
                    take('fallback', 200);
                    for (const key of ['evidence', 'unverified', 'results']) {
                        const items = value[key];
                        if (!Array.isArray(items)) continue;
                        // 只保留完整证据项，不截断引文后假装是完整原文。
                        const kept = [];
                        for (const item of items) {
                            const size = JSON.stringify(item).length + 2;
                            if (size > remaining) {
                                changed = true;
                                value.truncated = true;
                                break;
                            }
                            kept.push(item);
                            remaining -= size;
                        }
                        value[key] = kept;
                    }
                    take('content');
                } else
                    for (const key of skill ? ['instructions'] : oldFile ? ['content', 'output'] : ['stdout', 'stderr'])
                        if (typeof value[key] === 'string') value[key] = clip(value[key], limit);
                return { ...part, output: { ...out, value } };
            })
        };
    });
    return changed ? copy : messages;
}

// 对刚写入的 Markdown 做链接覆盖核对。只给出位置，不复述 URL 或将外部正文提升为指令。
export function citationGaps(messages: ModelMessage[]) {
    const last = messages.at(-1);
    if (
        last?.role !== 'tool' ||
        !last.content.some((p) => p.type === 'tool-result' && ['Write', 'Edit', 'apply_proposal'].includes(p.toolName))
    )
        return [];
    const seen = new Set<string>();
    const links = new Set<string>();
    function normalize(raw: unknown) {
        if (typeof raw !== 'string' || !URL.canParse(raw)) return;
        const url = new URL(raw);
        if (!['https:', 'http:'].includes(url.protocol)) return;
        return canonicalWebUrl(url.href);
    }
    function record(raw: unknown) {
        const url = normalize(raw);
        if (url) seen.add(url);
    }
    const writes = new Set(
        last.content.flatMap((p) =>
            p.type === 'tool-result' &&
            ['Write', 'Edit', 'apply_proposal'].includes(p.toolName) &&
            !p.output.type.startsWith('error')
                ? [p.toolCallId]
                : []
        )
    );
    for (const message of messages.slice(messages.map((m) => m.role).lastIndexOf('user') + 1)) {
        if (message.role === 'assistant' && Array.isArray(message.content))
            for (const call of message.content) {
                if (
                    call.type !== 'tool-call' ||
                    !['Write', 'Edit', 'apply_proposal'].includes(call.toolName) ||
                    !writes.has(call.toolCallId)
                )
                    continue;
                const input = call.input as {
                    path?: unknown;
                    file_path?: unknown;
                    content?: unknown;
                    new_string?: unknown;
                } | null;
                const path = input?.file_path ?? input?.path;
                const text = call.toolName === 'Write' ? input?.content : input?.new_string;
                if (typeof path !== 'string' || !/\.(md|markdown|mdx)$/i.test(path) || typeof text !== 'string')
                    continue;
                // 保留 URL 内成对括号，遇到 Markdown 链接的外层闭括号停止。
                for (const match of text.matchAll(/https?:\/\/[^\s<>\]"'，。；]+/gi)) {
                    let depth = 0,
                        raw = '';
                    for (const char of match[0]) {
                        if (char === ')' && --depth < 0) break;
                        if (char === '(') depth++;
                        raw += char;
                    }
                    const url = normalize(raw.replace(/&amp;/gi, '&').replace(/[.,!?*。，！？；：）】》`]+$/u, ''));
                    if (url) links.add(url);
                }
            }
        if (message.role !== 'tool') continue;
        for (const part of message.content) {
            if (part.type !== 'tool-result' || part.output.type !== 'json') continue;
            const out = part.output.value as JSONObject | null;
            if (part.toolName === 'WebFetch' && out?.ok === true) {
                record(out.url);
                record(out.finalUrl);
            }
            if (part.toolName === 'wait_agent' && out)
                for (const item of Array.isArray(out.results) ? out.results : [out]) {
                    const sources = (item as JSONObject | null)?.sources;
                    if (Array.isArray(sources))
                        for (const source of sources) record((source as JSONObject | null)?.url);
                }
        }
    }
    return [...links].flatMap((link, i) => (seen.has(link) ? [] : [i + 1]));
}
