import { randomUUID } from 'node:crypto';

import type { ExecutionUsage, AutomationRunOutcome, AutomationRunView } from '@zhuixun/shared';
import dayjs from 'dayjs';

import type { AutomationRunFn } from '@/modules/chat';
import type { IConversationService, StoredMessage } from '@/modules/conversations';
import { createLogger } from '@/platform/logging/index';

import { validateAutomationContent, type AutomationRecord } from './store';

const log = createLogger('AutomationDispatch');

/** 回灌框：对齐 deepseek-harness「scheduled message from the user」语义，原样带上任务 prompt。 */
const FRAMING = '这是一条来自【定时任务】的计划消息。请按下面的指令执行，并直接给出结果：';

/** 派发所需依赖（由装配点注入，automation 模块不直接取 chat/conversations 单例以便测试替换）。 */
export interface AutomationDispatchDeps {
    notify?: (payload: { title: string; body: string }) => Promise<boolean>;
    runAgent: AutomationRunFn;
    conversations: IConversationService;
}

export interface AutomationDispatchResult {
    retryable?: boolean;
    outcome: AutomationRunOutcome;
    delivery?: AutomationRunView['delivery'];
    conversationId?: string;
    error?: string;
    steps?: number;
    usage?: ExecutionUsage;
}

function textMessage(role: 'user' | 'assistant', content: string, record: AutomationRecord): StoredMessage {
    const metadata = {
        source: record.reminder && record.reminder !== 'off' ? 'reminder' : 'automation',
        automationId: record.id
    };
    return {
        metadata,
        id: randomUUID(),
        role,
        content,
        timestamp: Date.now(),
        parts: [{ type: 'text', text: content }]
    };
}

// 系统通知与普通对话完全独立。按实际投递结果结算，通知结果不确定时绝不自动重放。
async function deliverReminder(
    record: AutomationRecord,
    deps: AutomationDispatchDeps,
    conversationId: string
): Promise<AutomationDispatchResult> {
    const wantsSystem = record.reminder !== 'chat';
    let shown = false;
    if (wantsSystem && deps.notify) {
        try {
            shown = await deps.notify({ title: record.title, body: record.prompt });
        } catch {
            log.warn('系统通知异常，尝试写入会话', { id: record.id });
        }
    }
    if (shown && record.reminder === 'system') return { outcome: 'succeeded', delivery: 'system' };
    try {
        const trigger = textMessage('user', record.title, record);
        await deps.conversations.appendMessages(
            conversationId,
            [trigger, textMessage('assistant', record.prompt, record)],
            {
                title: record.title,
                requireExisting: !!record.sessionId
            }
        );
    } catch {
        return {
            outcome: 'failed',
            retryable: false,
            delivery: shown ? 'system' : 'failed',
            error: shown ? '已发送系统通知，但未能保存会话提醒' : '提醒未送达，请检查通知权限和关联会话'
        };
    }
    if (wantsSystem && !shown)
        return {
            outcome: 'failed',
            retryable: false,
            delivery: 'fallback',
            conversationId,
            error: '未确认系统通知展示，已改为会话提醒。请检查桌面客户端及通知权限。'
        };
    return { outcome: 'succeeded', delivery: shown ? 'both' : 'chat', conversationId };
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
    const now = dayjs();
    const scheduled = dayjs(record.nextRunAt ?? now.valueOf());
    const time = scheduled.format('HH:mm');
    const title = record.title.replaceAll('{{time}}', time);
    const prompt = record.prompt.replaceAll('{{time}}', time);
    try {
        signal?.throwIfAborted();
        // 同时保护升级前已保存、依赖交互 Bash 的旧任务。不擅自转换或执行其中的脚本。
        validateAutomationContent(record);
    } catch (error) {
        return { outcome: 'failed', retryable: false, error: String(error) };
    }
    if (record.reminder && record.reminder !== 'off')
        return deliverReminder({ ...record, title, prompt }, deps, conversationId);
    const framed = [
        FRAMING,
        '计划触发：' +
            scheduled.format('YYYY-MM-DD HH:mm:ss') +
            '，实际本地时间：' +
            now.format('YYYY-MM-DD HH:mm:ss') +
            '。时间冲突时以这里为准。',
        prompt
    ].join('\n');
    // 内部调度指令只交给本次模型，历史消息展示来源和标题。
    const trigger = textMessage('user', title, record);
    // 先落用户侧消息：即便执行失败，会话里也能看到这次触发。
    try {
        await deps.conversations.appendMessages(conversationId, [trigger], {
            title,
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
        const output = result.text?.trim() ?? '';
        const reported = output.startsWith('[AUTOMATION_FAILED]');
        const error = interrupted
            ? '执行提前结束（' + result.stopReason + '），请核对已完成的操作'
            : reported
              ? '任务未完成'
              : !output
                ? '本次自动化任务没有产生文本输出'
                : undefined;
        const body = reported ? output.slice('[AUTOMATION_FAILED]'.length).trim() : output;
        const text = [error, body].filter(Boolean).join('\n');
        // 模型已完成，写回失败不能算交付成功，也不能重试造成重复副作用。
        try {
            await deps.conversations.appendMessages(conversationId, [textMessage('assistant', text, record)], {
                title,
                requireExisting: true,
                replyToUserId: trigger.id
            });
        } catch {
            return {
                outcome: 'failed',
                conversationId,
                retryable: false,
                error: '任务已运行，但结果未能写入会话',
                steps: result.steps,
                usage: result.usage
            };
        }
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
            .appendMessages(conversationId, [textMessage('assistant', `任务执行失败：${message}`, record)], {
                title,
                requireExisting: true,
                replyToUserId: trigger.id
            })
            .catch(() => undefined);
        return { outcome: 'failed', conversationId, retryable: !started && !signal?.aborted, error: message };
    }
}
