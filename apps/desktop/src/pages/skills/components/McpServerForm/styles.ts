import { colors, spacing } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.mcp-server-form': {
            display: 'flex',
            flexDirection: 'column',
            containerType: 'inline-size',

            // 固定宽度会把窄弹窗中的移除按钮挤出可视区。
            '& .mcp-arg, & .mcp-pair': {
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) auto',
                alignItems: 'start',
                gap: spacing.xs,
                marginBottom: spacing.sm,
                '& > *': { minWidth: 0, marginBottom: 0 }
            },
            '& .mcp-pair': { gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 2fr) auto' },
            '@container (max-width: 420px)': {
                '& .mcp-pair': {
                    gridTemplateColumns: 'minmax(0, 1fr) auto',
                    '& > :nth-child(2)': { gridColumn: 1 },
                    '& > button': { gridColumn: 2, gridRow: 1 }
                }
            },

            '& .mcp-server-form-oauth-section': {
                padding: spacing.sm,
                border: `1px solid ${colors.hairline}`,
                borderRadius: 6,
                background: colors['surface-soft']
            }
        }
    });
});

export default useStyles;
