import { type LanguageModelUsage, type UIMessage } from 'ai';

import type { StoredMessage } from '@/modules/conversations';
import type { TranscriptMessage } from '@/modules/memory';

/** 从 file part 派生一个可读标签（用于仅附件消息的标题/内容兜底）。 */
function attachmentLabel(parts: Array<{ type?: string; mediaType?: string; filename?: string }>): string {
    const file = parts.find((p) => p.type === 'file');
    if (!file) return '';
    const isImage = (file.mediaType ?? '').startsWith('image/');
    const name = file.filename ? ` ${file.filename}` : '';
    return isImage ? `[图片]${name}` : `[文件]${name}`;
}

/**
 * usage → 落库/下发形态。
 *
 * 关键：totalTokens 是压缩判阈的基线，必须代表「本轮结束时的上下文大小」。provider 未给 totalTokens 时
 * 用 input+output 兜底；不要用整轮所有 step 的累加（见 stream 的 finish-step 处理）。
 */
export function toUsageMetadata(usage: LanguageModelUsage) {
    const { inputTokens, outputTokens, totalTokens, inputTokenDetails } = usage;
    const fallbackTotal = inputTokens != null && outputTokens != null ? inputTokens + outputTokens : undefined;
    return {
        inputTokens,
        outputTokens,
        totalTokens: totalTokens ?? fallbackTotal,
        cachedInputTokens: inputTokenDetails?.cacheReadTokens,
        cacheWriteTokens: inputTokenDetails?.cacheWriteTokens
    };
}

type Cost = { currency: 'CNY' | 'USD'; amount: number };
type TurnUsage = { turnTokens?: number; usageMissing?: boolean; estimatedCost?: Cost };

// 审批和提问续跑沿用同一条 assistant 消息。只累加每段新增用量，末步上下文仍单独计算。
export function accumulateTurnUsage(segment: TurnUsage, previous?: unknown) {
    if (previous === undefined) return segment;
    const prior = previous as TurnUsage | null;
    const before = prior?.turnTokens;
    const current = segment.turnTokens;
    // SDK 合并 metadata 时不会清除省略字段。缺报时显式覆盖旧小计，避免将其当成总量。
    if (
        prior?.usageMissing ||
        segment.usageMissing ||
        before == null ||
        current == null ||
        before < 0 ||
        current < 0 ||
        !Number.isSafeInteger(before) ||
        !Number.isSafeInteger(current) ||
        !Number.isSafeInteger(before + current)
    )
        return { turnTokens: null, usageMissing: true, estimatedCost: null };
    const a = prior?.estimatedCost,
        b = segment.estimatedCost;
    // 段间可能切换模型和单价，只累加同币种的已知费用。
    const estimatedCost =
        a && b && a.currency === b.currency && a.amount >= 0 && Number.isFinite(a.amount + b.amount)
            ? { currency: b.currency, amount: a.amount + b.amount }
            : null;
    return { turnTokens: before + current, estimatedCost };
}

/** UIMessage[] → 落库结构：抽出文本、透明保留 parts，丢弃无内容/无工具/无附件的消息 */
export function toStoredMessages(messages: UIMessage[]): StoredMessage[] {
    return messages
        .map((msg) => {
            const parts = (msg.parts ?? []) as Array<{
                type?: string;
                text?: string;
                mediaType?: string;
                filename?: string;
            }>;
            const text = parts
                .filter((p) => p.type === 'text')
                .map((p) => p.text ?? '')
                .join('');
            const hasTool = parts.some(
                (p) => typeof p.type === 'string' && (p.type.startsWith('tool-') || p.type === 'dynamic-tool')
            );
            const hasFile = parts.some((p) => p.type === 'file');
            // 仅附件（无文本）消息：content 兜底为附件标签，避免落库后气泡/标题为空
            const content = text || (hasFile ? attachmentLabel(parts) : '');
            return {
                id: msg.id,
                role: msg.role === 'assistant' ? ('assistant' as const) : ('user' as const),
                content,
                parts: msg.parts as unknown[],
                // 透传 metadata（含本轮最后一步 usage），供历史会话还原 token 用量展示
                metadata: msg.metadata,
                timestamp: Date.now(),
                _keep: content.length > 0 || hasTool || hasFile
            };
        })
        .filter((m) => m._keep)
        .map(({ _keep, ...m }) => m);
}

/** 取最新一条用户消息的纯文本（供记忆召回按当前问题挑相关条目）。 */
export function extractLatestUserText(messages: UIMessage[], latestOnly = false): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i];
        if (msg.role !== 'user') continue;
        const parts = (msg.parts ?? []) as Array<{ type?: string; text?: string }>;
        const text = parts
            .filter((p) => p.type === 'text')
            .map((p) => p.text ?? '')
            .join('')
            .trim();
        if (text || latestOnly) return text || undefined;
    }
    return undefined;
}

/** 最近一条用户消息的 id，作为文件检查点的「用户轮」key（回滚以此消息为边界）。 */
export function extractLatestUserMessageId(messages: UIMessage[]): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role === 'user') return messages[i]?.id;
    }
    return undefined;
}

/** 近 N 条消息转为抽取用的纯文本转写（丢弃无文本消息）。 */
export function toTranscript(messages: UIMessage[], limit = 12): TranscriptMessage[] {
    return (
        messages
            .slice(-limit)
            // 自动派发记录不是用户表达的长期偏好。
            .filter(
                (m) =>
                    !['automation', 'reminder'].includes((m.metadata as { source?: string } | undefined)?.source ?? '')
            )
            .map((m) => {
                const parts = (m.parts ?? []) as Array<{ type?: string; text?: string }>;
                const content = parts
                    .filter((p) => p.type === 'text')
                    .map((p) => p.text ?? '')
                    .join('')
                    .trim();
                return { role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const), content };
            })
            .filter((m) => m.content.length > 0)
    );
}

/**
 * 落库前合并：以原始（引用式、全量）历史为底，追加本轮模型新产出的消息（新 id）。
 * 关键点：
 * 1) 归一化会把附件展开成 base64；用原始消息保证落库是引用式，不撑大会话文件。
 * 2) 上下文自动压缩后，喂给模型的是「摘要 + 近期消息」，finalMessages 不含被摘要的早期消息；
 *    这里以原始全量 uiMessages 为底，保证磁盘与界面始终保留完整历史（非破坏式压缩）。
 */
export function mergeOriginalParts(original: UIMessage[], final: UIMessage[]): UIMessage[] {
    const origIds = new Set(original.filter((m) => m.id).map((m) => m.id));
    const appended = final.filter((m) => !(m.id && origIds.has(m.id)));
    // SDK 续跑可能沿用最后一条 assistant id；不能因为 id 已存在就丢掉本轮新工具调用。
    const finalById = new Map(final.map((m) => [m.id, m]));
    return [
        ...original.map((m, i) =>
            i === original.length - 1 && m.role === 'assistant' ? (finalById.get(m.id) ?? m) : m
        ),
        ...appended
    ];
}

/** 取最后一条 assistant 消息的文本（Stop hooks 输入）。 */
export function lastAssistantText(messages: UIMessage[]): string {
    for (let i = messages.length - 1; i >= 0; i--) {
        const message = messages[i];
        if (message.role !== 'assistant') continue;
        return message.parts
            .filter((p): p is Extract<typeof p, { type: 'text' }> => p.type === 'text')
            .map((p) => p.text)
            .join('\n');
    }
    return '';
}
