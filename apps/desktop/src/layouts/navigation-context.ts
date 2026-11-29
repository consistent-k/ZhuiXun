import { createContext } from 'react';

export const NavigationContext = createContext<{ compact: boolean; open: boolean; toggle: () => void }>({
    compact: false,
    open: false,
    toggle: () => {}
});
