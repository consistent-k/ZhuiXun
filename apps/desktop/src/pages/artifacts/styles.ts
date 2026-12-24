import { colors, listPageInset, rounded, spacing } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

export default createStyles(({ css }) =>
    css({
        '&.artifacts-page': {
            flex: 1,
            minWidth: 0,
            height: '100dvh',
            display: 'flex',
            flexDirection: 'column',
            background: colors.canvas,
            containerType: 'inline-size',
            '& main': { overflowY: 'auto', padding: `var(--page-block-inset) ${listPageInset('100cqi')}` },
            '& .filters': {
                display: 'flex',
                gap: spacing.sm,
                flexWrap: 'wrap',
                marginBottom: spacing.md,
                '& .zhuixun-form-item': { margin: 0, minWidth: 108, flex: '1 1 108px' },
                '& .query': { flex: '2 1 220px' },
                '& .favorite': { flex: '0 0 auto' }
            },
            '& ul.entries': { padding: 0, listStyle: 'none', margin: 0 },
            '& .entry': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                borderBottom: '1px solid ' + colors.hairline,
                paddingBlock: spacing.sm
            },
            '& .file': {
                flex: 1,
                minWidth: 0,
                textAlign: 'left',
                display: 'flex',
                alignItems: 'center',
                gap: spacing.sm,
                color: colors.ink,
                background: 'transparent',
                border: 0,
                borderRadius: rounded.md,
                cursor: 'pointer',
                padding: spacing.sm,
                '&:hover': { background: colors['surface-soft'] },
                '& .anticon': { color: colors.primary, fontSize: 20 },
                '& div': { minWidth: 0 },
                '& strong, & small': {
                    display: 'block',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                },
                '& strong': { fontSize: 14, fontWeight: 500 },
                '& small': { marginTop: 4, fontSize: 12, color: colors.muted }
            },
            '& .zhuixun-pagination': { marginTop: spacing.md, justifyContent: 'flex-end', flexWrap: 'wrap' },
            '@container (max-width: 480px)': { '& .filters .query': { flexBasis: '100%' } }
        }
    })
);
