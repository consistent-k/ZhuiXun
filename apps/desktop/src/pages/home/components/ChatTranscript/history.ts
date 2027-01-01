import type { UIMessage } from 'ai';

interface Position {
    anchorId: string;
    offset: number;
}

const positions = new Map<string, Position>();

export function savePosition(key: string, position?: Position) {
    positions.delete(key);
    if (position) positions.set(key, position);
    if (positions.size > 50) positions.delete(positions.keys().next().value!);
}

export function restorePosition(key: string, messages: readonly Pick<UIMessage, 'id'>[]) {
    const saved = positions.get(key);
    return saved && messages.some((m) => m.id === saved.anchorId) ? saved : undefined;
}

export function messageRow<T extends Pick<UIMessage, 'role' | 'id'>>(
    messages: readonly T[],
    i: number,
    prompt: number | undefined
) {
    const message = messages[i];
    return {
        message,
        turnId: prompt === undefined ? undefined : messages[prompt].id,
        isLast: i === messages.length - 1,
        endsTurn: message.role === 'assistant' && (!messages[i + 1] || messages[i + 1].role === 'user'),
        request: message.role === 'assistant' && messages[i - 1]?.role === 'user' ? messages[i - 1] : undefined,
        lastReply: message.role === 'user' && i === messages.length - 2 ? messages[i + 1] : undefined
    };
}

export function generationPhase(last?: Pick<UIMessage, 'role' | 'parts'>) {
    // 新一步等待响应时，上一段已结束的推理或工具结果不能继续充当运行状态。
    if (last?.role === 'assistant') {
        const part = last.parts.at(-1);
        if (part?.type === 'reasoning' && part.state !== 'done') return '正在推理';
        if (part?.type === 'text' && part.text && part.state !== 'done') return '正在回复';
        if (part && 'toolCallId' in part) {
            if (part.state === 'input-streaming') return '正在准备工具参数';
            if (part.state === 'input-available' || (part.state === 'approval-responded' && part.approval.approved))
                return '正在执行工具';
        }
    }
    return '等待模型响应';
}
