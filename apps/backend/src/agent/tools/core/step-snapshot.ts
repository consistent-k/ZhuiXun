import type { ModelMessage } from 'ai';

// AI SDK 每步创建独立的 messages 数组。同一步即使分时到达也只读取一次；审批和 hooks 仍逐次运行。
export function stepSnapshot<T>(read: () => T) {
    const cache = new WeakMap<ModelMessage[], T>();
    return async (_input: unknown, options?: { messages?: ModelMessage[] }) => {
        const messages = options?.messages;
        if (!messages) return read();
        if (!cache.has(messages)) cache.set(messages, read());
        return cache.get(messages)!;
    };
}
