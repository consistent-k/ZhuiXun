import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.connector-panel': {
            height: '100%',
            overflowY: 'auto',
            paddingBlock: 'var(--page-block-inset)',

            '& .connector-panel-heading': {
                margin: 0,
                fontSize: 21,
                fontWeight: 600,
                color: colors.ink
            },
            '& .connector-panel-section': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.sm,
                marginTop: spacing.lg,
                marginBottom: spacing.sm,
                '& h3': { margin: 0, fontSize: 16, color: colors.ink }
            },
            '& .connector-catalog-tools': { marginBottom: 20 },
            '& .connector-catalog-grid': {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(284px, 100%), 1fr))',
                gap: spacing.sm
            },
            '& .connector-app-card': {
                padding: spacing.md,
                display: 'flex',
                flexDirection: 'column',
                border: `1px solid ${colors.hairline}`,
                borderRadius: rounded.xl,
                background: colors.canvas,
                transition: 'border-color var(--motion-fast) var(--motion-ease)',
                '&:hover, &:focus-within': { borderColor: colors['surface-cream-strong'] },
                '& h3': { margin: 0, flex: 1, fontSize: 15, overflowWrap: 'anywhere', color: colors.ink },
                '& p': { margin: '12px 0 16px', flex: 1, color: colors.muted, fontSize: 13, lineHeight: 1.6 }
            },
            '& .connector-app-card-top, & .connector-app-card-bottom': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                '& .zhuixun-tag': {
                    margin: 0,
                    color: colors.muted,
                    fontSize: 12,
                    background: colors['surface-soft'],
                    border: 0,
                    borderRadius: 8
                }
            },
            '& .connector-app-icon': {
                display: 'grid',
                placeItems: 'center',
                width: 34,
                height: 34,
                borderRadius: rounded.xl,
                fontSize: 18,
                fontWeight: 600,
                background: colors['surface-soft'],
                color: colors.ink
            },

            '& .connector-app-ready': { fontSize: 13, color: colors.success },
            '& .connector-panel-toolbar': {
                display: 'flex',
                gap: spacing.sm,
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: spacing.md
            },

            '@media (max-width: 560px)': {
                '& .connector-panel-heading': { fontSize: 18 },
                '& .connector-panel-toolbar': { minHeight: 48, marginBottom: 12, flexWrap: 'wrap' },
                '& .connector-panel-toolbar .zhuixun-btn': { paddingInline: 10 }
            },
            '& .connector-panel-hint': {
                color: colors.muted,
                fontSize: 13
            },

            '& .connector-panel-server-card': {
                marginBottom: spacing.xs,
                borderRadius: rounded.xl
            },

            '& .connector-panel-card-header': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: spacing.xs
            },

            '& .connector-panel-card-title': {
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: spacing.xs,
                minWidth: 0,
                overflowWrap: 'anywhere',
                fontFamily: typography['title-sm'].fontFamily,
                fontSize: typography['title-sm'].fontSize,
                fontWeight: typography['title-sm'].fontWeight,
                color: colors.ink
            },

            '& .connector-panel-card-meta': {
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: spacing.sm,
                marginTop: spacing.xs,
                color: colors.muted,
                fontSize: 13,
                wordBreak: 'break-all'
            },

            '& .connector-panel-error': {
                color: colors.error
            },

            '& .connector-panel-tool-badge': {
                display: 'inline-flex',
                alignItems: 'center',
                gap: spacing.xxs,
                padding: `${spacing.xxs}px ${spacing.xs}px`,
                background: colors['surface-soft'],
                borderRadius: rounded.xs,
                fontSize: 13,
                color: colors.muted
            }
        }
    });
});

export default useStyles;
