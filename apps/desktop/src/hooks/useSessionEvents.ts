import { subscribeSessionEvents } from '@/services';
import type { SessionEvent } from '@/types/session';

import { useEventSubscription } from './useEventSubscription';

export function useSessionEvents(onEvent: (event: SessionEvent) => void): void {
    useEventSubscription(subscribeSessionEvents, onEvent);
}
