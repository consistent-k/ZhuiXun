import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.token-usage-indicator': {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            width: 24,
            height: 28,
            color: colors.muted,
            cursor: 'help'
        },

        // Popover 明细：纵向行布局
        '&.token-usage-indicator-detail': {
            display: 'flex',
            flexDirection: 'column',
            gap: spacing.xxs,
            minWidth: 140,
            fontSize: typography.caption.fontSize,

            '& .token-usage-indicator-detail-row': {
                display: 'flex',
                justifyContent: 'space-between',
                gap: spacing.md,
                padding: `${spacing.xxs}px 0`
            },

            '& .token-usage-indicator-detail-label': {
                color: colors.muted
            },

            '& .token-usage-indicator-detail-value': {
                color: colors.body,
                fontVariantNumeric: 'tabular-nums'
            },

            '& .token-usage-indicator-detail-sep': {
                borderTop: `1px solid ${colors.hairline}`,
                borderRadius: rounded.xs
            }
        }
    });
});

export default useStyles;
