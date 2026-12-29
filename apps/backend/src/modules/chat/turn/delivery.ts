import { randomUUID } from 'node:crypto';

import type { TextStreamPart, ToolSet } from 'ai';

import { commandSources } from '@/modules/workspace';

type Part = TextStreamPart<ToolSet>;
type Delta = Extract<Part, { type: 'text-delta' }>;
const marker = 'ZHUIXUN_SOURCE ';
function registration(line: string, sources: Map<string, string>) {
    if (!line.startsWith(marker)) return false;
    try {
        const data = JSON.parse(line.slice(marker.length));
        return (
            typeof data?.title === 'string' &&
            typeof data.url === 'string' &&
            sources.get(new URL(data.url).href) === data.title.trim().slice(0, 180)
        );
    } catch {
        return false;
    }
}

// 只暂存可能的登记行前缀，普通正文立即透传，分块边界不影响协议识别。
function filterLines(sources: Map<string, string>) {
    let pending = '',
        start = true;
    return (text: string, end = false) => {
        let output = '';
        for (const chunk of text.split(/(?<=\n)/)) {
            const line = pending + chunk;
            pending = '';
            if (
                start &&
                !end &&
                !line.endsWith('\n') &&
                line.length <= 2400 &&
                (marker.startsWith(line) || line.startsWith(marker))
            ) {
                pending = line;
                continue;
            }
            if (!start || line.length > 2401 || !registration(line, sources)) output += line;
            start = line.endsWith('\n');
        }
        return output;
    };
}

// 只依据当轮事件补充可核对的状态，不重放工具，也不把推理内容当作答案。
export function deliveryGuard(skip: () => boolean) {
    const sources = new Map<string, string>();
    const filters = new Map<string, { filter: ReturnType<typeof filterLines>; part: Delta }>();
    const reasoning = new Set<string>();
    let hasText = false,
        seen = false,
        blocked = false,
        finished = false;
    const endBlocks = (c: TransformStreamDefaultController<Part>) => {
        for (const [id, { filter, part }] of filters) {
            const text = filter('', true);
            if (text) {
                hasText ||= text.trim().length > 0;
                c.enqueue({ ...part, text });
            }
            c.enqueue({ type: 'text-end', id });
        }
        filters.clear();
        for (const id of reasoning) c.enqueue({ type: 'reasoning-end', id });
        reasoning.clear();
    };
    const append = (c: TransformStreamDefaultController<Part>, message: string) => {
        const id = randomUUID();
        c.enqueue({ type: 'text-start', id });
        c.enqueue({ type: 'text-delta', id, text: '\n\n> ' + message });
        c.enqueue({ type: 'text-end', id });
    };
    return new TransformStream<Part, Part>({
        transform(part, c) {
            switch (part.type) {
                case 'start-step':
                    hasText = false;
                    seen = true;
                    break;
                case 'reasoning-start':
                    reasoning.add(part.id);
                    seen = true;
                    break;
                case 'reasoning-end':
                    reasoning.delete(part.id);
                    break;
                case 'text-delta': {
                    seen = true;
                    const filter = filters.get(part.id)?.filter ?? filterLines(sources);
                    filters.set(part.id, { filter, part });
                    const text = filter(part.text);
                    if (text) {
                        hasText ||= text.trim().length > 0;
                        c.enqueue({ ...part, text });
                    }
                    return;
                }
                case 'text-end': {
                    const entry = filters.get(part.id);
                    if (entry) {
                        const text = entry.filter('', true);
                        if (text) {
                            hasText ||= text.trim().length > 0;
                            c.enqueue({ ...entry.part, text });
                        }
                        filters.delete(part.id);
                    }
                    break;
                }
                case 'error':
                case 'abort':
                case 'tool-approval-request':
                    blocked = true;
                    break;
                case 'tool-result':
                    // 示例行也可能符合协议，只过滤本轮成功命令实际登记过的来源。
                    if (part.toolName === 'Bash')
                        for (const [url, title] of commandSources(part.output as Record<string, unknown>))
                            sources.set(url, title);
                    break;
                case 'tool-call':
                    if (part.toolName === 'askUserQuestion') blocked = true;
                    break;
                case 'finish-step':
                    endBlocks(c);
                    break;
                case 'finish': {
                    finished = true;
                    endBlocks(c);
                    if (
                        !seen ||
                        blocked ||
                        skip() ||
                        part.finishReason === 'error' ||
                        part.finishReason === 'content-filter'
                    )
                        break;
                    // 不解读回答、命令或工具输出的措辞。只有最后一步完全没有正文才提示。
                    if (!hasText) append(c, '本轮未收到完整交付。请核对执行记录后再继续。');
                    break;
                }
            }
            c.enqueue(part);
        },
        flush(c) {
            if (!finished && !blocked && !skip() && seen) {
                endBlocks(c);
                append(c, '模型响应中断，未收到结束信号。请核对执行记录后再继续。');
            }
        }
    });
}
