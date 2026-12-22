const bindings = {
    new: ['Mod', 'N'],
    settings: ['Mod', ','],
    search: ['Mod', 'K'],
    find: ['Mod', 'F'],
    quickOpen: ['Mod', 'Shift', 'Space'],
    newline: ['Shift', 'Enter'],
    command: ['/']
} as const;

export type ShortcutAction = keyof typeof bindings;

// 视觉键帽、原生提示与辅助技术分别使用平台符号、可读键名和标准键值。
export function shortcut(action: ShortcutAction, mac = window.zhuixun?.platform === 'darwin') {
    const keys = bindings[action].map((key) => (key === 'Mod' ? (mac ? 'Meta' : 'Control') : key));
    const labels = keys.map((key) =>
        key === 'Meta' ? 'Command' : key === 'Control' ? 'Ctrl' : key === ',' ? '逗号键' : key
    );
    return {
        aria: keys.join('+'),
        title: labels.join(' + '),
        caps: keys.map((key, i) =>
            key === 'Meta' ? '⌘' : key === 'Shift' && mac ? '⇧' : key === ',' ? ',' : labels[i]
        )
    };
}
