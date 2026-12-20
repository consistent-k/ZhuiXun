import { colors, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.app-update-panel': {
            display: 'flex',
            flexDirection: 'column',
            gap: spacing.md,
            // 更新服务可能返回无空格的长错误或版本号，避免撑开设置页。
            overflowWrap: 'anywhere',
            paddingTop: 20,
            borderTop: `1px solid ${colors['hairline-soft']}`,

            '& .app-update-panel-title': {
                fontFamily: typography['title-sm'].fontFamily,
                fontSize: 14,
                fontWeight: typography['title-sm'].fontWeight,
                color: colors.ink
            },

            '& .app-update-panel-row': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.sm,
                flexWrap: 'wrap'
            },

            '& .app-update-panel-label': {
                fontWeight: 500,
                color: colors.ink
            },

            '& .app-update-panel-hint': {
                color: colors.muted,
                fontSize: 13
            },

            '& .app-update-panel-error': {
                color: colors.error,
                fontSize: 13
            }
        }
    });
});

export default useStyles;
