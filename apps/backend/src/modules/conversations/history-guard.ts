import { isToolOrFile } from './messages';
import type { StoredMessage, SavedConversation, TurnMeta } from './types';
import { ConversationConflictError } from './types';
export function guardAppend(base: SavedConversation, incoming: StoredMessage[], meta: TurnMeta) {
    // 在同一写队列内复核客户端快照，避免旧窗口的流式追加复活已回滚的历史。
    const guard = meta.historyGuard;
    const expected = guard?.expectedReplyId;
    const history = base.messages;
    const conflict = () => new ConversationConflictError('会话历史已变更，请重新加载后重试');
    const alreadyReplaced =
        expected &&
        guard?.finishing &&
        incoming.at(-1)?.role === 'assistant' &&
        history.length === incoming.length &&
        history.every((m, i) => m.id === incoming[i].id);
    if (
        guard?.baseMessageIds?.some(
            (key, i) => history[i]?.id !== key && !(alreadyReplaced && i === history.length - 1)
        )
    )
        throw conflict();
    let previous = history;
    if (expected) {
        // 重发期间不提前覆盖原问题。仅在拿到有效回复后，一次写入新问答，断线也无需前端补写。
        const oldReply = history.at(-1);
        const question = history.at(-2);
        if (
            (!alreadyReplaced && oldReply?.id !== expected) ||
            oldReply?.role !== 'assistant' ||
            question?.role !== 'user' ||
            incoming[history.length - 2]?.role !== 'user' ||
            history.slice(0, -1).some((m, i) => incoming[i]?.id !== m.id)
        )
            throw conflict();
        // 手工构造重发也不能借替换末条回复移除审批、工具执行记录或附件。
        if (!alreadyReplaced && oldReply.parts?.some(isToolOrFile)) throw conflict();
        if (incoming.length === history.length - 1) return null;
        if (!guard?.finishing || incoming.length !== history.length || incoming.at(-1)?.role !== 'assistant')
            throw conflict();
        // 与桌面 hasReply 一致，只有空白的中断回复不能挤掉上一个有效版本。
        const reply = incoming.at(-1)!;
        if (!reply.content.trim() && !reply.parts?.some(isToolOrFile)) return null;
        previous = history.slice(0, -1);
        incoming = incoming.slice(-2);
    }
    return { previous, incoming };
}
