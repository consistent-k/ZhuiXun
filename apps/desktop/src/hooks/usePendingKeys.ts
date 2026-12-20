import { useCallback, useRef, useState } from 'react';

// 启停 API 是反转操作。卡片和详情共用同一把锁，防止连点反转两次，其他条目仍可独立操作。
export function usePendingKeys() {
    const busy = useRef(new Set<string>());
    const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
    const run = useCallback(async (id: string, action: () => Promise<void>) => {
        if (busy.current.has(id)) return;
        busy.current.add(id);
        setPending(new Set(busy.current));
        try {
            await action();
        } finally {
            busy.current.delete(id);
            setPending(new Set(busy.current));
        }
    }, []);
    return { pending, run };
}
