import { useEffect, useEffectEvent } from 'react';

type Subscribe<T> = (onEvent: (event: T) => void, onError: (error: unknown) => void, ready: () => void) => () => void;

/** 页面级订阅沿用 3 秒重试间隔，卸载时取消活动连接和排队的重试。 */
export function useEventSubscription<T>(
    subscribe: Subscribe<T>,
    onEvent: (event: T) => void,
    onReady?: (reconnected: boolean) => void
): void {
    const ready = useEffectEvent((reconnected: boolean) => onReady?.(reconnected));
    const dispatch = useEffectEvent(onEvent);

    useEffect(() => {
        let stopped = false;
        let reconnecting = false;
        let unsubscribe = () => {};
        let retryTimer: ReturnType<typeof setTimeout> | undefined;

        const connect = () => {
            if (stopped) return;
            unsubscribe = subscribe(
                (event) => dispatch(event),
                () => {
                    if (stopped) return;
                    reconnecting = true;
                    retryTimer = setTimeout(connect, 3000);
                },
                () => {
                    if (stopped) return;
                    ready(reconnecting);
                    // 原生 EventSource 自动重连只再次触发 open，不经过上面的失败回调。
                    reconnecting = true;
                }
            );
        };
        connect();

        return () => {
            stopped = true;
            clearTimeout(retryTimer);
            unsubscribe();
        };
    }, [subscribe]);
}
