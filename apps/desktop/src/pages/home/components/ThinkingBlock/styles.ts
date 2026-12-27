import { colors, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.thinking-block': {
            marginBottom: spacing.sm,

            '& .thinking-title': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                width: '100%',
                minWidth: 0,
                minHeight: 28,
                padding: 0,
                border: 0,
                background: 'transparent',
                font: 'inherit',
                fontSize: typography['body-sm'].fontSize,
                textAlign: 'left',
                color: colors.muted,
                cursor: 'pointer',
                '&:hover, &:focus-visible': { color: colors.ink },
                '& > svg:last-child': { marginLeft: 'auto' }
            },

            '& .thinking-label': {
                flexShrink: 0,

                '&.is-running': {
                    color: colors.primary
                }
            },

            '& .thinking-summary': {
                flex: '1 1 auto',
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: colors.muted,
                fontSize: typography.caption.fontSize
            },

            // 思考正文相对正式回答弱化：更小字号 + 降透明度，和最终答案做视觉区分
            '& .x-markdown-light': {
                fontSize: typography['body-sm'].fontSize,
                opacity: 0.82
            }
        }
    });
});

export default useStyles;
