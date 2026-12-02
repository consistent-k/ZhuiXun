import { useEffect, useEffectEvent } from 'react';

type Subscribe<T> = (onEvent: (event: T) => void, onError: (error: unknown) => void) => () => void;

/** 页面级订阅沿用 3 秒重试间隔，卸载时取消活动连接和排队的重试。 */
export function useEventSubscription<T>(subscribe: Subscribe<T>, onEvent: (event: T) => void): void {
    const dispatch = useEffectEvent(onEvent);

    useEffect(() => {
        let stopped = false;
        let unsubscribe = () => {};
        let retryTimer: ReturnType<typeof setTimeout> | undefined;

        const connect = () => {
            if (stopped) return;
            unsubscribe = subscribe(
                (event) => dispatch(event),
                () => {
                    if (stopped) return;
                    retryTimer = setTimeout(connect, 3000);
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
