import { createContext } from 'react';

/** 表头公开的导航能力契约，由布局提供；不依赖具体布局，也不与组件导出混用以保持 Fast Refresh。 */
export const NavigationContext = createContext<{ compact: boolean; open: boolean; toggle: () => void }>({
    compact: false,
    open: false,
    toggle: () => {}
});
