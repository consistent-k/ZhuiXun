import type { UIMessage } from 'ai';

export function indexTurns(messages: readonly Pick<UIMessage, 'role'>[]) {
    const prompts: number[] = [];
    const turns: number[] = [];
    messages.forEach((message, i) => {
        if (message.role === 'user') prompts.push(i);
        turns.push(prompts.length - 1);
    });
    return { prompts, turns };
}

export function markerRanges(count: number, height: number) {
    if (count < 3) return [];
    const total = Math.min(count, 60, Math.max(1, Math.floor((height - 104) / 12)));
    return Array.from({ length: total }, (_, i) => ({
        start: Math.floor((i * count) / total),
        end: Math.floor(((i + 1) * count) / total)
    }));
}

export function preview(message: UIMessage) {
    const text = message.parts.find((part) => part.type === 'text' && part.text.trim());
    if (text?.type === 'text') return text.text.trim().slice(0, 240);
    return message.parts.find((part) => part.type === 'file')?.filename || '未命名提问';
}
