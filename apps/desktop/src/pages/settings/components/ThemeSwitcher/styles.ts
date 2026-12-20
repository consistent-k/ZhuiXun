import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.theme-switcher': {
            display: 'grid',
            // 按容器宽度自适应列数：每列至少 132px，剩余空间等分，窄则自动换行
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 132px), 1fr))',
            gap: spacing.sm,
            maxWidth: 500,

            '& .theme-switcher-card': {
                textAlign: 'start',
                font: 'inherit',
                color: 'inherit',
                position: 'relative',
                minWidth: 0,
                padding: spacing.xs,
                border: `1px solid ${colors.hairline}`,
                borderRadius: rounded.xl,
                background: colors.canvas,
                cursor: 'pointer',
                transition:
                    'border-color var(--motion-fast) var(--motion-ease), box-shadow var(--motion-fast) var(--motion-ease)',

                '&:is(:hover, :focus-visible):not(.is-active)': {
                    borderColor: colors.muted
                },

                '&.is-active': {
                    borderColor: colors.ink,
                    boxShadow: `0 0 0 1px ${colors.ink}`
                }
            },

            '& .theme-switcher-preview': {
                display: 'block',
                width: '100%',
                maxHeight: 92,
                borderRadius: rounded.md,
                overflow: 'hidden',
                border: `1px solid ${colors.hairline}`
            },

            '& .theme-switcher-meta': {
                marginTop: spacing.xs,
                paddingInline: 4,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.xs
            },

            '& .theme-switcher-name': {
                fontFamily: typography['title-sm'].fontFamily,
                fontSize: 14,
                fontWeight: typography['title-sm'].fontWeight,
                color: colors.ink
            },

            '& .theme-switcher-check': {
                color: colors.ink,
                fontSize: 16
            },

            '& .theme-switcher-desc': {
                marginTop: spacing.xxs,
                paddingInline: 4,
                fontSize: 12,
                color: colors.muted
            }
        }
    });
});

export default useStyles;
