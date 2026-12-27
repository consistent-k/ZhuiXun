import { colors, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.activity-group': {
            color: colors.muted,
            '& .activity-note': { marginBlock: 6 },
            '& .activity-note .stream-md > .x-markdown': {
                '--text-color': colors.muted,
                '--font-size': '14px'
            },
            '& .activity-group-header': {
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: spacing.xs,
                width: '100%',
                minWidth: 0,
                minHeight: 28,
                padding: 0,
                border: 'none',
                background: 'transparent',
                color: colors.muted,
                '&:hover, &:focus-visible': { color: colors.ink },
                font: 'inherit',
                textAlign: 'left',
                cursor: 'pointer'
            },

            '& .activity-group-label': {
                minWidth: 0,
                overflowWrap: 'anywhere',
                fontSize: 14
            },

            '& .activity-group-duration': {
                flexShrink: 0,
                color: colors.muted,
                fontSize: typography.caption.fontSize
            },

            '& .activity-group-running': {
                minWidth: 0,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: colors.primary,
                fontFamily: typography.code.fontFamily,
                fontSize: typography.caption.fontSize
            },

            '& .activity-group-auto': {
                flexShrink: 0,
                color: colors.muted,
                fontSize: typography.caption.fontSize
            },

            '& .activity-group-attention': {
                flexShrink: 0,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                color: colors.warning,
                fontSize: typography.caption.fontSize
            },

            '& .activity-group-chevron': {
                flexShrink: 0,
                color: colors.muted,
                transition: 'transform var(--motion-fast) var(--motion-ease)',
                transform: 'rotate(0deg)',

                '&.is-expanded': {
                    transform: 'rotate(90deg)'
                }
            },

            '& .activity-group-body': {
                marginTop: spacing.xs,
                marginLeft: 7,
                paddingLeft: 14,
                borderLeft: `1px solid ${colors['hairline-soft']}`
            },

            '& .activity-group-body .task-list-card': {
                background: 'transparent',
                border: 0,
                padding: 0,
                marginBlock: spacing.sm
            },

            // 组内最后一张卡不再额外留白，避免组底部出现双倍间距
            '& .activity-group-body > .tool-card:last-child': {
                marginBottom: 0
            },

            '@media (prefers-reduced-motion: reduce)': {
                '& .activity-group-chevron': {
                    transition: 'none'
                }
            }
        }
    });
});

export default useStyles;
