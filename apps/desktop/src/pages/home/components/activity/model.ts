import { getToolName, isToolUIPart, type FileUIPart, type ReasoningUIPart, type TextUIPart, type UIMessage } from 'ai';

import { ASK_USER_QUESTION_TOOL, type AnyToolPart } from '@/chat/interactions';

/**
 * Agent 活动流视图模型：把 AI SDK 的 `UIMessage.parts` 转成可渲染的 `TimelineNode[]`。
 *
 * 这里只做纯函数派生，不改消息、不新增 store：
 * - 连续工具 part 跨 SDK 步骤聚合成一个 `work` 节点；
 * - 思考 / 正文 / 附件是硬边界，遇到即断开当前工具组；
 * - askUserQuestion 与任务清单保持独立节点，不参与折叠。
 */

export type ToolRunStatus =
    'preparing' | 'waiting-approval' | 'running' | 'success' | 'warning' | 'error' | 'denied' | 'canceled';

export type ToolCategory =
    | 'command'
    | 'read'
    | 'write'
    | 'edit'
    | 'search'
    | 'web'
    | 'subagent'
    | 'plan'
    | 'question'
    | 'memory'
    | 'skill'
    | 'mcp'
    | 'other';

export interface ToolItem {
    /** tool part 原引用，presenter 从 input/output/state 取数 */
    part: AnyToolPart;
    toolCallId: string;
    toolName: string;
    category: ToolCategory;
    status: ToolRunStatus;
    /** 由策略/hook 自动批准：仍渲染工具卡，但不出现审批卡 */
    autoApproved: boolean;
}

export type TimelineNode =
    | { kind: 'reasoning'; key: string; part: ReasoningUIPart; count: number }
    | { kind: 'text'; key: string; part: TextUIPart }
    | { kind: 'file'; key: string; part: FileUIPart }
    | { kind: 'work'; key: string; items: ToolItem[] }
    | { kind: 'task'; key: string; part: AnyToolPart }
    | { kind: 'question'; key: string; part: AnyToolPart };

/** 任务清单工具（后端 agent/tools/task-tools.ts） */
export const TASK_TOOLS: ReadonlySet<string> = new Set(['TaskCreate', 'TaskUpdate', 'TaskList']);

/** 是否为业务软失败（工具 execute 正常返回，但业务上未生效） */
export function isSoftFailure(output: unknown): boolean {
    if (!output || typeof output !== 'object') return false;
    const record = output as Record<string, unknown>;
    return record.ok === false || record.success === false;
}

/** 软失败的人话原因 */
export function softFailureMessage(output: unknown): string | undefined {
    if (!output || typeof output !== 'object') return undefined;
    const record = output as Record<string, unknown>;
    for (const key of ['message', 'error', 'reason']) {
        const value = record[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
}

/** Bash 退出码（非零归为 warning，不算工具错误） */
export function bashExitCode(output: unknown): number | null {
    if (!output || typeof output !== 'object') return null;
    const value = (output as Record<string, unknown>).exitCode;
    return typeof value === 'number' ? value : null;
}

export function categorize(toolName: string): ToolCategory {
    if (toolName.startsWith('mcp__')) return 'mcp';
    switch (toolName) {
        case 'Bash':
            return 'command';
        case 'Read':
            return 'read';
        case 'Write':
            return 'write';
        case 'Edit':
            return 'edit';
        case 'Grep':
        case 'Glob':
        case 'LS':
            return 'search';
        case 'WebFetch':
            return 'web';
        case 'Task':
            return 'subagent';
        case 'TaskCreate':
        case 'TaskUpdate':
        case 'TaskList':
            return 'plan';
        case ASK_USER_QUESTION_TOOL:
            return 'question';
        case 'read_memory':
        case 'write_memory':
        case 'delete_memory':
            return 'memory';
        case 'load_skill':
        case 'list_skills':
        case 'create_skill':
        case 'update_skill':
            return 'skill';
        default:
            return 'other';
    }
}

/** AI SDK part 状态 → 统一运行状态 */
export function normalizeToolStatus(part: AnyToolPart): ToolRunStatus {
    switch (part.state) {
        case 'input-streaming':
            return 'preparing';
        case 'input-available':
            return 'running';
        case 'approval-requested':
            // 自动审批不弹卡，直接按执行中展示
            return part.approval.isAutomatic ? 'running' : 'waiting-approval';
        case 'approval-responded':
            return part.approval.approved ? 'running' : 'denied';
        case 'output-denied':
            return 'denied';
        case 'output-error':
            return 'error';
        case 'output-available': {
            if (getToolName(part) === 'Task' && (part.output as { canceled?: unknown } | undefined)?.canceled === true)
                return 'canceled';
            if (isSoftFailure(part.output)) return 'warning';
            // 历史子任务没有 ok 字段，失败或耗尽步数时可能只返回 error 或空文本。
            if (getToolName(part) === 'Task') {
                const output = part.output as { error?: unknown; result?: unknown } | undefined;
                if (output?.error || typeof output?.result !== 'string' || !output.result.trim()) return 'warning';
            }
            if (getToolName(part) === 'Bash') {
                const exitCode = bashExitCode(part.output);
                if (exitCode != null && exitCode !== 0) return 'warning';
            }
            return 'success';
        }
        default:
            return 'success';
    }
}

const STATUS_RANK: Record<ToolRunStatus, number> = {
    error: 5,
    denied: 5,
    'waiting-approval': 4,
    running: 3,
    preparing: 2,
    warning: 1,
    success: 0,
    canceled: 0
};

/** 组状态取组内最高优先级 */
export function groupStatus(items: readonly ToolItem[]): ToolRunStatus {
    let current: ToolRunStatus = 'success';
    for (const item of items) {
        if (STATUS_RANK[item.status] > STATUS_RANK[current]) current = item.status;
    }
    return current;
}

export function isActiveStatus(status: ToolRunStatus): boolean {
    return status === 'preparing' || status === 'running' || status === 'waiting-approval';
}

/** 读取工具入参为普通对象；流式半截参数或非对象一律返回空对象 */
export function readInput(item: ToolItem): Record<string, unknown> {
    const part = item.part;
    const input = 'input' in part ? part.input : undefined;
    return input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
}

/** 读取工具返回；未产出时返回 undefined */
export function readOutput(item: ToolItem): unknown {
    const part = item.part;
    return 'output' in part ? part.output : undefined;
}

export function readOutputRecord(item: ToolItem): Record<string, unknown> {
    const output = readOutput(item);
    return output && typeof output === 'object' && !Array.isArray(output) ? (output as Record<string, unknown>) : {};
}

/** 取对象里第一个非空字符串字段 */
export function readString(record: Record<string, unknown>, keys: readonly string[]): string {
    for (const key of keys) {
        const value = record[key];
        if (typeof value === 'string' && value.trim()) return value;
    }
    return '';
}

export function buildTimeline(parts: UIMessage['parts'] = []): TimelineNode[] {
    const nodes: TimelineNode[] = [];
    let bucket: ToolItem[] = [];
    let checklist: Extract<TimelineNode, { kind: 'task' }> | undefined;

    const flush = () => {
        if (bucket.length === 0) return;
        // key 锚定首个 toolCallId：流式追加子项时 key 不变，展开态不会丢
        nodes.push({ kind: 'work', key: `work:${bucket[0].toolCallId}`, items: bucket });
        bucket = [];
    };

    parts.forEach((part, index) => {
        // SDK 每步可能只调用一个工具，步骤标记没有可见内容，不应把连续工具拆成单卡。
        if (part.type === 'step-start') return;
        if (part.type === 'text') {
            if (!part.text) return;
            flush();
            nodes.push({ kind: 'text', key: `text:${index}`, part });
            return;
        }
        if (part.type === 'reasoning') {
            if (!part.text.trim()) return;
            flush();
            // 不能用 part.id：AI SDK 的 reasoning id 形如 reasoning-0，同一消息多个 step 会重复，
            // 直接当 key 会触发 "two children with the same key"；parts 顺序稳定，用 index 唯一。
            // 成功的清单更新没有独立卡片，相邻已结束的思考合为一栏，保留正文与中断状态边界。
            const previous = nodes.at(-1);
            if (part.state !== 'streaming' && previous?.kind === 'reasoning' && previous.part.state !== 'streaming') {
                previous.part = { ...previous.part, text: previous.part.text + '\n\n---\n\n' + part.text };
                previous.count++;
            } else nodes.push({ kind: 'reasoning', key: `reasoning:${index}`, part, count: 1 });
            return;
        }
        if (part.type === 'file') {
            flush();
            nodes.push({ kind: 'file', key: `file:${index}`, part });
            return;
        }
        if (!isToolUIPart(part)) return;

        const toolName = getToolName(part);
        if (toolName === ASK_USER_QUESTION_TOOL) {
            flush();
            nodes.push({ kind: 'question', key: part.toolCallId, part });
            return;
        }
        if (TASK_TOOLS.has(toolName)) {
            // 三种清单工具均返回全量快照；仅显示创建结果会把已完成的清单停在 0/N。
            // 只更新同一回复里的视图节点，不改存储消息，不把失败提示覆盖掉。
            const output =
                'output' in part ? (part.output as { tasks?: unknown; failed?: unknown } | undefined) : undefined;
            if (part.state === 'output-available' && Array.isArray(output?.tasks) && !isSoftFailure(output)) {
                if (checklist) checklist.part = part;
                else if (output.tasks.length) {
                    flush();
                    checklist = { kind: 'task', key: part.toolCallId, part };
                    nodes.push(checklist);
                }
                if (Array.isArray(output.failed) && output.failed.length) {
                    flush();
                    nodes.push({
                        kind: 'task',
                        key: part.toolCallId + ':failed',
                        part: {
                            ...part,
                            output: {
                                ok: false,
                                message: output.failed
                                    .map((f) => (typeof f?.message === 'string' ? f.message : '部分任务更新失败'))
                                    .join('；')
                            }
                        }
                    });
                }
            } else if (part.state === 'output-error' || isSoftFailure(output) || toolName === 'TaskCreate') {
                flush();
                nodes.push({ kind: 'task', key: part.toolCallId, part });
            }
            return;
        }

        bucket.push({
            part,
            toolCallId: part.toolCallId,
            toolName,
            category: categorize(toolName),
            status: normalizeToolStatus(part),
            autoApproved: 'approval' in part && part.approval?.isAutomatic === true
        });
    });

    flush();
    return nodes;
}

export interface WorkSummary {
    counts: { category: ToolCategory; count: number }[];
    /** 当前正在执行的工具，供组头不展开也能看到进展 */
    running?: { category: ToolCategory; detail: string };
    deniedCount: number;
    errorCount: number;
    /** 软失败 / 非零退出码：不强制展开，但组头要有可见提示 */
    warningCount: number;
    allSettled: boolean;
    autoApprovedCount: number;
}

const CATEGORY_ORDER: ToolCategory[] = [
    'command',
    'read',
    'edit',
    'write',
    'search',
    'web',
    'subagent',
    'plan',
    'skill',
    'memory',
    'mcp',
    'question',
    'other'
];

/** 组头分类计数的人话标签 */
export const CATEGORY_LABEL: Record<ToolCategory, string> = {
    command: '命令',
    read: '读取',
    write: '写入',
    edit: '编辑',
    search: '检索',
    web: '网页',
    subagent: '子任务',
    plan: '计划',
    question: '问答',
    memory: '记忆',
    skill: '技能',
    mcp: 'MCP',
    other: '其他'
};

export function summarizeWork(items: readonly ToolItem[]): WorkSummary {
    const counts = new Map<ToolCategory, number>();
    let running: ToolItem | undefined;
    let autoApprovedCount = 0;
    let warningCount = 0;
    let deniedCount = 0;
    let errorCount = 0;

    for (const item of items) {
        counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
        if (item.autoApproved) autoApprovedCount += 1;
        if (item.status === 'warning') warningCount += 1;
        if (item.status === 'denied') deniedCount += 1;
        if (item.status === 'error') errorCount += 1;
        if (item.status === 'running' || item.status === 'preparing') running = item;
    }

    return {
        counts: CATEGORY_ORDER.filter((category) => counts.has(category)).map((category) => ({
            category,
            count: counts.get(category) ?? 0
        })),
        running: running ? { category: running.category, detail: describeToolInput(running) } : undefined,
        deniedCount,
        errorCount,
        warningCount,
        allSettled: items.every((item) => !isActiveStatus(item.status)),
        autoApprovedCount
    };
}

/** 组头运行中摘要：取工具入参里最有信息量的一个字符串 */
export function describeToolInput(item: ToolItem): string {
    const input = readInput(item);
    const value = readString(input, [
        'command',
        'pattern',
        'path',
        'file_path',
        'url',
        'description',
        'name',
        'skillId'
    ]);
    return value ? value.replace(/\s+/g, ' ').trim() : item.toolName;
}

// 仅压合已结束的操作过程。中段报告、最后一段答复和交互卡片始终留在原位。
export function processRanges(nodes: TimelineNode[]) {
    const ranges = new Map<number, { end: number; count: number; issues: number }>();
    const lastText = nodes.findLastIndex((n) => n.kind === 'text' && n.part.text.trim());
    let start = 0,
        count = 0,
        issues = 0;
    function flush(end: number) {
        if (count >= 3 && end - start > 1) ranges.set(start, { end, count, issues });
        count = issues = 0;
        start = end + 1;
    }
    nodes.forEach((node, i) => {
        if (node.kind === 'reasoning') return;
        if (
            node.kind === 'text' &&
            i < lastText &&
            node.part.text.length <= 140 &&
            !/[\n#|？?]|\]\(/.test(node.part.text.trim())
        )
            return;
        if (node.kind === 'work' && node.items.every((item) => !isActiveStatus(item.status))) {
            count += node.items.length;
            issues += node.items.filter((item) => item.status !== 'success').length;
            return;
        }
        flush(i);
    });
    flush(nodes.length);
    return ranges;
}
