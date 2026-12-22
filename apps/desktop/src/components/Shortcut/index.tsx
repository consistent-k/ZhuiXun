import { colors } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

import { shortcut, type ShortcutAction } from './keys';

const useStyles = createStyles(({ css }) =>
    css({
        display: 'inline-flex',
        alignItems: 'center',
        verticalAlign: 'middle',
        gap: 3,
        flexShrink: 0,
        whiteSpace: 'nowrap',
        userSelect: 'none',
        '& kbd': {
            display: 'inline-grid',
            placeItems: 'center',
            boxSizing: 'border-box',
            minWidth: 19,
            height: 19,
            paddingInline: 4,
            borderRadius: 5,
            border: '1px solid ' + colors.hairline,
            background: colors['surface-soft'],
            color: colors.muted,
            fontFamily: 'inherit',
            fontSize: 11,
            lineHeight: 1,
            fontWeight: 500
        },
        '& kbd[data-symbol]': { fontSize: 13, paddingInline: 2 }
    })
);

export default function Shortcut({ action }: { action: ShortcutAction }) {
    const { styles } = useStyles();
    const { title, caps } = shortcut(action);
    return (
        <span className={styles.toString()} role="img" aria-label={title} title={title}>
            {caps.map((cap) => (
                <kbd key={cap} data-symbol={['⌘', '⇧'].includes(cap) ? cap : undefined}>
                    {cap}
                </kbd>
            ))}
        </span>
    );
}
