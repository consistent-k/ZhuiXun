type Key = Pick<
    KeyboardEvent,
    'key' | 'altKey' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'defaultPrevented' | 'isComposing'
>;

// macOS 的 Ctrl+N、Ctrl+K 是原生编辑命令，不能用它们触发导航或抢走输入焦点。
export function desktopShortcut(event: Key, mac: boolean, editingForm = false) {
    if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        event.metaKey === event.ctrlKey ||
        event.metaKey !== mac
    )
        return;
    switch (event.key.toLowerCase()) {
        case 'k':
            return 'search';
        case 'n':
            return editingForm ? undefined : 'new';
        case ',':
            return editingForm ? undefined : 'settings';
    }
}
