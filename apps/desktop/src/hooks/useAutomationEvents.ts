import { subscribeAutomationEvents } from '@/services';
import type { AutomationEvent } from '@/types/automation';

import { useEventSubscription } from './useEventSubscription';

export function useAutomationEvents(onEvent: (event: AutomationEvent) => void): void {
    useEventSubscription(subscribeAutomationEvents, onEvent);
}
