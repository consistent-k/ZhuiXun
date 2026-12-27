import type { StoredMessage } from './types';

/**
 * 按既有落盘 JSON 语义捕获 opaque 消息/工具输出（支持 toJSON，忽略函数属性）。
 * 不能对这些载荷直接 structuredClone：SDK finalMessages 可保留工具结果的 toJSON 方法。
 * 压缩 CAS 的 expected 不经过此投影，避免抹平 undefined 等严格比较差异。
 */
export function snapshotPersistedData<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * 消息时间戳以**首次落库**为准：同 id 的消息沿用已存时间戳，新消息才取调用方值（缺省为本次保存时刻）。
 *
 * 前端写穿与后端 persistTurn 每次都整单 upsert、且都给每条消息填 `Date.now()`，若不在这里收口，
 * 每保存一次所有历史消息的时间都被改写为同一时刻（实测会话里 user/assistant 时间戳完全相同）。
 * 后端在请求开始时先落 user 消息、流结束再落 assistant，因此两者各自得到真实的发生时刻。
 */
export function preserveMessageTimestamps(
    incoming: StoredMessage[],
    previous: StoredMessage[] | undefined,
    now: number
): StoredMessage[] {
    const known = new Map<string, number>();
    for (const m of previous ?? []) {
        if (typeof m.timestamp === 'number') known.set(m.id, m.timestamp);
    }
    return incoming.map((m) => ({ ...m, timestamp: known.get(m.id) ?? m.timestamp ?? now }));
}

export function isToolOrFile(part: unknown) {
    const type = (part as { type?: unknown } | null)?.type;
    return typeof type === 'string' && (type.startsWith('tool-') || type === 'dynamic-tool' || type === 'file');
}

/**
 * 合并消息：已存顺序为底，新 id 追加，同 id 以新内容覆盖但保留首次落库时间戳。
 * 用于 `appendMessages` —— 请求起始与 onFinish 各自带来同一批历史消息，按 id 去重才不会重复落盘。
 */
export function mergeMessages(existing: StoredMessage[], incoming: StoredMessage[], now: number): StoredMessage[] {
    const positions = new Map(existing.map((m, i) => [m.id, i]));
    const merged = existing.map((m) => ({ ...m }));
    for (const msg of incoming) {
        const at = positions.get(msg.id);
        if (at === undefined) {
            positions.set(msg.id, merged.length);
            merged.push({ ...msg, timestamp: msg.timestamp ?? now });
        } else {
            merged[at] = { ...msg, timestamp: merged[at].timestamp ?? msg.timestamp ?? now };
        }
    }
    return merged;
}

/** 由首条用户消息派生标题（与前端 send() 的截断规则一致）。 */
export function deriveTitleFromMessages(messages: StoredMessage[]): string {
    const firstUser = messages.find((m) => m.role === 'user');
    const text = firstUser?.content?.trim() || '新会话';
    return text.slice(0, 20) + (text.length > 20 ? '...' : '');
}
