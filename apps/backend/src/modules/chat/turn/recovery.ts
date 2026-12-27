import { convertToModelMessages, type UIMessageStreamWriter, type UIMessage } from 'ai';

import {
    createOverflowHandler,
    reactiveCompactContext,
    type CompactionMarker,
    type PreOutputRecoveryHandler
} from '@/agent/compaction';
import { createRetryHandler } from '@/agent/model/resilience';
import type { RunTrace } from '@/agent/runtime/trace';
import type { ResolvedModel } from '@/config/types';
import type { IConversationService } from '@/modules/conversations';
import { createLogger } from '@/platform/logging/index';

import type { createRoutedAgent } from '../agents/runner';

const log = createLogger('Chat');
export function recoveryHandlers(options: {
    trace: RunTrace;
    agent: Awaited<ReturnType<typeof createRoutedAgent>>;
    config: ResolvedModel;
    store: IConversationService;
    chatId: string;
    canResume: boolean;
    signal?: AbortSignal;
    writer: Pick<UIMessageStreamWriter<UIMessage>, 'write'>;
    modelMessages: UIMessage[];
    streamMessages: UIMessage[];
    onCompact: (scope: string | undefined, marker?: CompactionMarker) => void;
}) {
    const { agent, config, store, chatId, canResume, signal, writer, modelMessages, onCompact } = options;
    const optionsTrace = options.trace;
    let { streamMessages } = options;
    // 首输出前错误恢复链（重试复用同一 agent 实例）：
    // 1) 超窗 → 用更激进的检查点重压一次再重试（仅合法会话，需读写检查点）；
    // 2) 限流/过载/断连 → 退避重试，期间下发瞬态 data-retry 供前端展示「正在重试」。
    const handlers: PreOutputRecoveryHandler[] = [];
    if (canResume) {
        handlers.push(
            createOverflowHandler(async (options) => {
                try {
                    const outcome = await reactiveCompactContext(
                        {
                            store,
                            sessionId: chatId,
                            messages: modelMessages,
                            model: config,
                            signal,
                            onCompacting: () =>
                                writer.write({
                                    type: 'data-compaction',
                                    data: { phase: 'start' },
                                    transient: true
                                })
                        },
                        streamMessages
                    );
                    if (!outcome.changed) return null;
                    streamMessages = outcome.modelInput;
                    optionsTrace.recovery('compacted');
                    onCompact(outcome.usageScope, outcome.marker);
                    if (outcome.marker) {
                        writer.write({
                            type: 'data-compaction',
                            data: { phase: 'done', ...outcome.marker },
                            transient: true
                        });
                    }
                    const prompt = await convertToModelMessages(outcome.modelInput, {
                        tools: agent.tools
                    });
                    const nextOptions = { ...options, prompt };
                    const retried = await agent.stream(nextOptions as Parameters<typeof agent.stream>[0]);
                    return { stream: retried.stream, options: nextOptions };
                } catch (err) {
                    log.warn('上下文超限后的反应式压缩失败', { err });
                    return null;
                }
            })
        );
    }
    handlers.push(
        createRetryHandler({
            onRetry: (event) => {
                optionsTrace.recovery('retry');
                log.warn('模型请求失败，准备重试', { chatId, ...event });
                writer.write({
                    type: 'data-retry',
                    data: { phase: 'start', ...event },
                    transient: true
                });
            },
            onRecovered: () => {
                optionsTrace.recovery('recovered');
                writer.write({ type: 'data-retry', data: { phase: 'done' }, transient: true });
            }
        })
    );

    return handlers;
}
