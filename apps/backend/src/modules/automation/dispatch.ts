import { randomUUID } from 'node:crypto';

import type { ExecutionUsage, AutomationRunOutcome } from '@zhuixun/shared';

import type { AutomationRunFn } from '@/modules/chat';
import type { IConversationService, StoredMessage } from '@/modules/conversations';
import { createLogger } from '@/platform/logging/index';

import type { AutomationRecord } from './store';

const log = createLogger('AutomationDispatch');

/** 回灌框：对齐 deepseek-harness「scheduled message from the user」语义，原样带上任务 prompt。 */
const FRAMING = '这是一条来自【定时任务】的计划消息。请按下面的指令执行，并直接给出结果：';

/** 派发所需依赖（由装配点注入，automation 模块不直接取 chat/conversations 单例以便测试替换）。 */
export interface AutomationDispatchDeps {
    runAgent: AutomationRunFn;
    conversations: IConversationService;
}

export interface AutomationDispatchResult {
    retryable?: boolean;
    outcome: AutomationRunOutcome;
    conversationId: string;
    error?: string;
    steps?: number;
    usage?: ExecutionUsage;
}

function textMessage(role: 'user' | 'assistant', content: string): StoredMessage {
    return { id: randomUUID(), role, content, timestamp: Date.now(), parts: [{ type: 'text', text: content }] };
}

/**
 * 执行一次自动化任务：把 prompt 以计划消息框回灌进目标会话（绑定 sessionId 续原会话，否则新建），
 * 跑 headless agent 到完成，用户消息与结果都落库，供前端在会话里查看。返回结算所需的结果。
 *
 * 失败不抛：转成 outcome='failed' + error 返回，由调度器据此结算退避。
 */
export async function dispatchAutomation(
    record: AutomationRecord,
    deps: AutomationDispatchDeps,
    signal?: AbortSignal
): Promise<AutomationDispatchResult> {
    const conversationId = record.sessionId ?? randomUUID();
    const framed = `${FRAMING}\n\n${record.prompt}`;

    const trigger = textMessage('user', framed);
    // 先落用户侧消息：即便执行失败，会话里也能看到这次触发。
    try {
        await deps.conversations.appendMessages(conversationId, [trigger], {
            title: record.title,
            requireExisting: !!record.sessionId
        });
    } catch (error) {
        return { outcome: 'failed', conversationId, retryable: false, error: String(error) };
    }

    // 工具开始后即使模型抛错也无法排除外部副作用，禁止自动重放。
    let started = false;
    try {
        signal?.throwIfAborted();
        const result = await deps.runAgent(framed, {
            ...(signal ? { abortSignal: signal } : {}),
            sessionId: conversationId,
            onToolStart: () => {
                started = true;
            }
        });
        // 工具可能已经生效。截断后保留部分内容和用量，但不能标记成功或立即重放。
        const interrupted = result.stopReason && result.stopReason !== 'stop';
        const error = interrupted ? '执行提前结束（' + result.stopReason + '），请核对已完成的操作' : undefined;
        const text = error
            ? [error, result.text].filter(Boolean).join('\n')
            : result.text?.trim() || '（本次自动化任务没有产生文本输出）';
        await deps.conversations
            .appendMessages(conversationId, [textMessage('assistant', text)], {
                title: record.title,
                requireExisting: true,
                replyToUserId: trigger.id
            })
            .catch((err) => log.warn('写入执行结果失败', { id: record.id, err }));
        if (error)
            return {
                outcome: 'failed',
                error,
                conversationId,
                steps: result.steps,
                usage: result.usage,
                retryable: false
            };
        log.info('自动化任务执行完成', { id: record.id, conversationId, steps: result.steps });
        return { outcome: 'succeeded', conversationId, steps: result.steps, usage: result.usage };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log.error('自动化任务执行失败', { id: record.id, err: error });
        await deps.conversations
            .appendMessages(conversationId, [textMessage('assistant', `任务执行失败：${message}`)], {
                title: record.title,
                requireExisting: true,
                replyToUserId: trigger.id
            })
            .catch(() => undefined);
        return { outcome: 'failed', conversationId, retryable: !started && !signal?.aborted, error: message };
    }
}
