import { isToolUIPart, type UIMessage } from 'ai';

export interface Revision {
    question: string;
    answer: string;
}

export function messageText(message: Pick<UIMessage, 'role' | 'parts'>) {
    return message.parts
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join(message.role === 'user' ? '' : '\n\n');
}

export function canReplaceReply(message: UIMessage) {
    return (
        message.role === 'assistant' &&
        message.parts.some((p) => p.type === 'text' && p.text.trim()) &&
        !message.parts.some((p) => isToolUIPart(p) || p.type === 'file')
    );
}

export function versions(request?: UIMessage): Revision[] {
    const value = (request?.metadata as { replyVersions?: unknown } | undefined)?.replyVersions;
    return Array.isArray(value)
        ? value.filter(
              (v): v is Revision =>
                  typeof v?.question === 'string' && typeof v?.answer === 'string' && !!v.answer.trim()
          )
        : [];
}

// 仅替换末轮普通问答，历史消息、工具调用及命令都不能通过编辑被截断或重新执行。
export function prepareRevision(messages: UIMessage[], expectedId: string, edited?: string): UIMessage | undefined {
    const answer = messages.at(-1);
    const request = messages.at(-2);
    if (!answer || answer.id !== expectedId || !canReplaceReply(answer) || request?.role !== 'user') return;
    if (
        edited !== undefined &&
        (!edited.trim() || edited.trim().startsWith('/') || request.parts.some((p) => p.type !== 'text'))
    )
        return;
    const snapshot = { question: messageText(request), answer: messageText(answer) };
    const history = versions(request);
    const previous = history.at(-1);
    if (previous?.question !== snapshot.question || previous.answer !== snapshot.answer) history.push(snapshot);
    return {
        ...request,
        parts: edited === undefined ? request.parts : [{ type: 'text', text: edited.trim() }],
        metadata: { ...(typeof request.metadata === 'object' ? request.metadata : {}), replyVersions: history }
    };
}
