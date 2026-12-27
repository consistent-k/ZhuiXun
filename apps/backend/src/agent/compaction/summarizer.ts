/**
 * 上下文压缩摘要器：把早期对话转写成一段摘要文本。范式对齐 `features/conversations/title-generator`：
 * 复用同一 provider 通道（{@link createModel}）、best-effort（失败/超时/空返回一律 null，调用方降级，绝不抛错）。
 * 领域无关：忠实保留关键事实、数据与待办，不新增结论、不编造。
 */
import { generateText } from 'ai';

import { createModel } from '@/agent/model/provider';
import type { ResolvedModel } from '@/config/types';
import { createLogger } from '@/platform/logging/index';

import { SUMMARY_SYSTEM_PROMPT } from './prompts';

const log = createLogger('ContextCompaction');

/** 摘要输出上限：推理型模型会先吃输出预算做思考，预算过小会导致正文为空，故放宽。 */
const SUMMARY_MAX_OUTPUT_TOKENS = 2048;

/**
 * 生成/更新上下文摘要。
 *
 * @param transcript 需要并入摘要的对话转写文本（通常是早期消息）
 * @param previousSummary 已有摘要（滚动压缩时并入）；无则传 undefined
 * @param model 已解析的模型配置（含密钥）
 * @param instructions 用户手动压缩时附带的保留要点（可选）
 * @returns 摘要文本；不可用（失败/空）时为 null
 */
export async function generateCompactionSummary(
    transcript: string,
    previousSummary: string | undefined,
    model: ResolvedModel,
    instructions?: string,
    signal?: AbortSignal
): Promise<string | null> {
    const trimmed = transcript.trim();
    if (!trimmed) return null;
    // 用户经 /compact 给出的保留要点：作为额外要求附在末尾，不替换系统提示里的忠实摘要约束
    const extra = instructions?.trim() ? `\n\n【用户对本次摘要的额外要求】\n${instructions.trim()}` : '';
    const prompt =
        (previousSummary ? `【已有摘要】\n${previousSummary}\n\n` : '') +
        `【需要并入摘要的对话记录】\n${trimmed}${extra}\n\n请输出更新后的完整摘要。`;
    try {
        const { text } = await generateText({
            model: createModel(model),
            instructions: SUMMARY_SYSTEM_PROMPT,
            prompt,
            maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
            temperature: 0.3,
            abortSignal: signal
        });
        const out = (text ?? '').trim();
        if (!out) {
            log.warn('摘要生成结果为空，放弃本轮压缩');
            return null;
        }
        return out;
    } catch (err) {
        log.warn('摘要生成失败，放弃本轮压缩', { err });
        return null;
    }
}
