import { type UIMessage } from 'ai';

import type { ResolvedModel } from '@/config/types';
import type { ApprovalTurn, IConversationService, TurnMeta } from '@/modules/conversations';
import { ConversationConflictError, generateConversationTitle, isValidConversationId } from '@/modules/conversations';
import type { ProjectRoot } from '@/modules/projects';
import { createLogger } from '@/platform/logging/index';

import { toStoredMessages } from './messages';
import { ChatTurnError } from './types';

const log = createLogger('Chat');
/**
 * 落库一轮会话：`appendMessages` 内部串行 + 按 id 合并，起始 user 与 onEnd assistant
 * 两次并发调用不会互相覆盖（旧实现是队列外读 + 整单覆盖，存在覆盖风险）。
 * 后台轮次和续跑必须写入，普通前台轮次可由仍在线的前端补存；问题答案也走既有会话保存，不要求独立 ACK。
 */
export async function persistTurn(
    store: IConversationService,
    chatId: string,
    messages: UIMessage[],
    ctx: {
        projectId?: string;
        roots?: ProjectRoot[];
        personaId?: string;
        modelRef?: string;
        approvalTurn?: ApprovalTurn;
    },
    requireSave = false,
    guard?: TurnMeta['historyGuard']
): Promise<boolean> {
    if (!isValidConversationId(chatId)) return false;
    const stored = toStoredMessages(messages);
    if (stored.length === 0) return false;
    try {
        await store.appendMessages(chatId, stored, {
            initialSettingsOnly: true,
            historyGuard: guard,
            projectId: ctx.projectId,
            roots: ctx.roots,
            personaId: ctx.personaId,
            modelRef: ctx.modelRef,
            approvalTurn: ctx.approvalTurn
        });
        return true;
    } catch (err) {
        if (err instanceof ConversationConflictError) throw new ChatTurnError(409, err.message);
        if (requireSave) throw err;
        log.warn('服务端落库失败（忽略，前端仍会落库）', { chatId, err });
        return false;
    }
}

/**
 * 首轮会话标题生成（并发、不阻塞流式）：仅当会话尚无 AI 标题且处于首轮（无 assistant 消息）时，
 * 用激活模型总结首条用户消息，落库为权威标题（`updateTitle` 置 titleAuto 锁），
 * 并在生成成功时回调上报，供流末 finish metadata 即时下发前端。
 * best-effort：任何失败都忽略，标题沿用派生值。
 */
export async function maybeGenerateFirstTurnTitle(
    store: IConversationService,
    chatId: string,
    messages: UIMessage[],
    model: ResolvedModel,
    onTitle: (title: string) => void
): Promise<void> {
    try {
        const firstUser = toStoredMessages(messages).find((m) => m.role === 'user')?.content;
        if (!firstUser) return;
        const existing = await store.get(chatId);
        const hasAssistant = (existing?.messages ?? []).some((m) => m.role === 'assistant');
        if (existing?.titleAuto || hasAssistant) return; // 已 AI 命名或非首轮
        const title = await generateConversationTitle(firstUser, model);
        if (!title) return;
        // 只有已落库的标题才能下发，避免手动改名或保存失败后前端显示过期结果。
        const saved = await store.updateTitle(chatId, title, { auto: true, onlyIfUnlocked: true });
        if (saved) onTitle(saved.title);
    } catch (err) {
        log.warn('首轮标题生成失败（忽略）', { chatId, err });
    }
}
