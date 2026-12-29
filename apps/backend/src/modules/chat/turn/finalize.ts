import type { SessionEventSource } from '@zhuixun/shared';
import { getToolName, isToolUIPart, type UIMessage } from 'ai';

import type { LoopStopReason } from '@/agent/loop/guard';
import { settleTurn } from '@/agent/runtime/outcome';
import type { GoalSubmission } from '@/agent/tools/core/submission';
import type { IConversationService, TurnMeta } from '@/modules/conversations';
import type { createHookRunner } from '@/modules/hooks';
import { runMemoryMaintenance } from '@/modules/memory';
import { updateWorkspace } from '@/modules/workspace';
import { createLogger } from '@/platform/logging/index';

import type { TurnMachine } from '../turn-machine';

import { toStoredMessages, toTranscript, mergeOriginalParts, lastAssistantText } from './messages';
import { persistTurn } from './persistence';

const log = createLogger('Chat');
/**
 * 本轮停止原因（写入 finish metadata，前端据此提示「继续」/「重试」）：
 * 护栏截停优先；否则流出错记为 error；正常结束不写。
 */
export function resolveStopReason(
    guard: LoopStopReason | undefined,
    failed: boolean
): LoopStopReason | 'error' | undefined {
    return guard ?? (failed ? 'error' : undefined);
}

export async function finalizeTurn(input: {
    chatId: string;
    turnId?: string;
    origin: SessionEventSource;
    uiMessages: UIMessage[];
    finalMessages: UIMessage[];
    goalSubmission?: GoalSubmission;
    isAborted: boolean;
    streamFailed: boolean;
    stopReason?: LoopStopReason;
    machine: TurnMachine;
    store: IConversationService;
    settings: Parameters<typeof persistTurn>[3];
    guard?: TurnMeta['historyGuard'];
    hooks: ReturnType<typeof createHookRunner>;
    workspaceUpdates: Promise<void>;
}) {
    const {
        chatId,
        turnId,
        origin,
        uiMessages,
        finalMessages,
        isAborted,
        streamFailed,
        stopReason,
        machine,
        store,
        settings,
        guard,
        hooks,
        workspaceUpdates
    } = input;
    const { approvalTurn, projectId } = settings;
    // SDK 在 abort part 后仍调用 onEnd，保留部分回复，但不能记成 completed。
    if (isAborted && machine.phase === 'streaming') machine.abort();
    const merged = mergeOriginalParts(uiMessages, finalMessages);
    // 出错/中止时 onError 可能已把状态推进到终态；此时仍要落库，但不再迁移。
    if (machine.phase === 'streaming' || machine.phase === 'compacting') {
        machine.to('finalizing');
    }
    const lastMessage = merged.at(-1);
    // 只有本轮真实执行的提交工具可以结束目标。把交付说明作为可见正文保存，忽略历史或客户端伪造的状态。
    const submission =
        origin === 'goal' && !isAborted && !streamFailed && !stopReason ? input.goalSubmission : undefined;
    if (submission && lastMessage?.role === 'assistant') {
        lastMessage.parts = [...lastMessage.parts, { type: 'text', text: submission.summary, state: 'done' }];
        lastMessage.metadata = { ...(lastMessage.metadata ?? {}), goalStatus: submission.status };
    }
    const pending =
        lastMessage?.role === 'assistant' &&
        lastMessage.parts.some(
            (part) =>
                isToolUIPart(part) &&
                (part.state === 'approval-requested' ||
                    (getToolName(part) === 'askUserQuestion' && part.state === 'input-available'))
        )
            ? { id: lastMessage.id, parts: lastMessage.parts }
            : undefined;
    // 中断没有 finish 帧。结束流式状态，同时独立记录中断，避免历史回放显示仍在思考。
    if (
        (isAborted ||
            streamFailed ||
            lastMessage?.parts.some(
                (part) => (part.type === 'text' || part.type === 'reasoning') && part.state === 'streaming'
            )) &&
        !pending &&
        lastMessage?.role === 'assistant' &&
        lastMessage.id !== uiMessages.at(-1)?.id
    ) {
        merged[merged.length - 1] = {
            ...lastMessage,
            metadata: { ...(lastMessage.metadata ?? {}), interrupted: true },
            parts: lastMessage.parts.map((part) =>
                (part.type === 'text' || part.type === 'reasoning') && part.state === 'streaming'
                    ? { ...part, state: 'done' as const }
                    : part
            )
        };
    }

    // append 成功只能证明历史写入。纯推理和空消息会被投影过滤，后台没有前端可以补发回复。
    const hasReply = lastMessage?.role === 'assistant' && toStoredMessages([lastMessage]).length > 0;
    if (origin !== 'user' && !isAborted && !streamFailed && !hasReply) throw new Error('后台轮次未生成可保存的回复');
    const saved = await persistTurn(
        store,
        chatId,
        merged,
        { ...settings, approvalTurn: approvalTurn ? { ...approvalTurn, pending } : undefined },
        origin !== 'user',
        guard && { ...guard, finishing: true }
    );
    const settled = settleTurn({
        origin,
        aborted: isAborted,
        failed: streamFailed,
        saved,
        pending: !!pending,
        stopReason,
        goalSubmitted: submission?.status === 'done'
    });
    if (settled.deliveryFailed) throw new Error(pending ? '未能保存待确认操作，请重新提交请求' : '后台结果未保存');
    try {
        await workspaceUpdates;
        if (turnId)
            await updateWorkspace(chatId, turnId, (turn) => {
                turn.summary.status = settled.workspaceStatus;
            });
    } catch (err) {
        log.warn('工作区收尾失败，保留模型结果', { chatId, err });
    }
    void runMemoryMaintenance({
        transcript: toTranscript(merged),
        projectId,
        sessionId: chatId
    }).catch((err) => {
        // 维护是后台 best-effort，拒绝必须被观察，不能成为未处理 Promise。
        log.warn('记忆维护失败（忽略）', { chatId, err });
    });
    if (machine.phase === 'finalizing') machine.to('completed');
    // Stop hooks：fire-and-forget，仅通知 / 记录，不阻止结束
    void hooks
        .stop({
            stopReason: resolveStopReason(stopReason, streamFailed),
            lastAssistantText: lastAssistantText(merged)
        })
        .catch((err) => log.warn('Stop hooks 执行失败（忽略）', { chatId, err }));

    return {
        result: settled.result,
        saved,
        pending: !!pending,
        goalOutput: origin === 'goal' && hasReply ? { message: lastMessage, pending: !!pending } : undefined
    };
}
