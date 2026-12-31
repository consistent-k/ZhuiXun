import { subscribeSessionEvents } from '@/services';
import { useSessionRuntimeStore } from '@/stores/sessionRuntimeStore';
import type { SessionEvent } from '@/types/session';

import { useEventSubscription } from './useEventSubscription';

function subscribe(onEvent: (event: SessionEvent) => void, onError: (err: unknown) => void) {
    return subscribeSessionEvents(onEvent, onError, () => void useSessionRuntimeStore.getState().refreshJobs());
}

export function useSessionEvents(onEvent: (event: SessionEvent) => void): void {
    useEventSubscription(subscribe, onEvent);
}
