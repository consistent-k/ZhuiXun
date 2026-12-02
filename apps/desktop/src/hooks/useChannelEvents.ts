import { subscribeChannelEvents, type ChannelMessageEvent } from '@/services';

import { useEventSubscription } from './useEventSubscription';

export function useChannelEvents(onEvent: (event: ChannelMessageEvent) => void): void {
    useEventSubscription(subscribeChannelEvents, onEvent);
}
