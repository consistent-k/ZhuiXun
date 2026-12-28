import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.web-access-panel': {
            containerType: 'inline-size',
            '& .zhuixun-radio-group': { flexShrink: 0 },
            '@container (max-width: 540px)': {
                '& .web-access-row:last-child': { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.sm }
            },
            '& .web-access-rows': {
                display: 'flex',
                flexDirection: 'column'
            },

            '& .web-access-row': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.sm,
                padding: `${spacing.md}px 0`,
                borderBottom: `1px solid ${colors.hairline}`,

                '&:first-child': {
                    paddingTop: 0
                }
            },

            '& .web-access-title': {
                fontFamily: typography['title-sm'].fontFamily,
                fontSize: 15,
                fontWeight: typography['title-sm'].fontWeight,
                color: colors.ink
            },

            '& .web-access-hint': {
                color: colors.muted,
                fontSize: typography['body-sm'].fontSize,
                lineHeight: 1.6,
                marginTop: spacing.xs
            },

            '& .web-access-grid': {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 150px), 1fr))',
                gap: spacing.md,
                marginTop: spacing.md
            },

            '& .web-access-columns': {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
                gap: spacing.md,
                marginTop: spacing.md
            },

            '& .web-access-field': {
                minWidth: 0,
                '& .zhuixun-input-number': { width: '100%' },
                display: 'flex',
                flexDirection: 'column',
                gap: spacing.xs,
                color: colors.body,
                fontSize: typography['body-sm'].fontSize
            },

            '& .web-access-field-label': {
                color: colors.muted,
                fontSize: typography['body-sm'].fontSize
            },

            '& .web-group': {
                borderBottom: `1px solid ${colors.hairline}`,
                '&[open]': { paddingBottom: spacing.md },
                '& summary': {
                    display: 'flex',
                    alignItems: 'center',
                    gap: spacing.xs,
                    cursor: 'pointer',
                    paddingBlock: spacing.md,
                    color: colors.ink,
                    fontWeight: 500,
                    '& span': {
                        marginLeft: 'auto',
                        fontSize: 12,
                        fontWeight: 400,
                        color: colors.muted,
                        textAlign: 'right'
                    },
                    '&::after': {
                        content: '""',
                        width: 6,
                        height: 6,
                        borderRight: `1.5px solid ${colors.muted}`,
                        borderBottom: `1.5px solid ${colors.muted}`,
                        transform: 'rotate(45deg)',
                        marginRight: 4
                    }
                },
                '&[open] summary': { paddingBottom: 0, '&::after': { transform: 'rotate(225deg)' } }
            },
            '& .web-empty': {
                textAlign: 'center',
                background: colors['surface-soft'],
                padding: spacing.xl,
                borderRadius: rounded.lg,
                marginTop: spacing.lg,
                '& button': { marginTop: spacing.md }
            },
            '& .web-services-head': {
                marginTop: spacing.xs,
                borderBottom: 'none',
                flexWrap: 'wrap',
                '& span': { fontWeight: 400 }
            },
            '& .search-default': { flex: '1 1 150px', minWidth: 0 },
            '& .search-service': { flexWrap: 'wrap' },
            '& .search-name': { flex: '1 1 180px', minWidth: 0 },
            '& .web-access-actions': {
                marginTop: spacing.md,
                paddingBlock: spacing.sm,
                display: 'flex',
                justifyContent: 'flex-end',
                gap: spacing.xs,
                flexWrap: 'wrap',
                background: colors.canvas,
                '&.is-dirty': {
                    position: 'sticky',
                    bottom: 0,
                    zIndex: 2,
                    borderTop: `1px solid ${colors.hairline}`,
                    // 滚动容器底部有页面内边距，固定操作栏下方也需要遮住滚动中的表单。
                    '&::after': {
                        content: '""',
                        position: 'absolute',
                        insetInline: 0,
                        top: '100%',
                        height: 'var(--page-block-inset)',
                        background: colors.canvas
                    }
                }
            },
            '& .zhuixun-switch': { flexShrink: 0 },
            '& .web-access-test': {
                marginTop: spacing.md,
                padding: spacing.md,
                background: colors['surface-soft'],
                borderRadius: rounded.lg
            },

            '& .web-access-test-row': {
                '& input': { flex: 1, minWidth: 0 },
                display: 'flex',
                gap: spacing.sm,
                flexWrap: 'wrap',
                marginTop: spacing.md
            },

            '& .web-access-test-result': {
                overflowWrap: 'anywhere',
                marginTop: spacing.sm,
                fontSize: typography['body-sm'].fontSize,

                '&.web-access-test-result--ok': {
                    color: colors.success
                },

                '&.web-access-test-result--error': {
                    color: colors.error
                }
            }
        }
    });
});

export default useStyles;
