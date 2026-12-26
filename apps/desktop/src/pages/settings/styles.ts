import { colors, formColumn, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.settings-page': {
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            height: '100dvh',
            '& .settings-page-mobile-nav': { display: 'none' },
            '@media (max-width: 760px)': {
                '& .settings-page-mobile-nav': {
                    display: 'inline-flex',
                    margin: 'var(--page-block-inset) 16px 0',
                    borderRadius: rounded.lg,
                    flexShrink: 0
                },
                '& .settings-page-tab-nav': { display: 'none' }
            },
            background: colors.canvas,

            '& .settings-page-content': {
                display: 'flex',
                flex: 1,
                overflow: 'hidden'
            },

            '& .settings-page-tab-nav': {
                width: 'clamp(152px, 14vw, 184px)',
                minWidth: 148,
                flex: 'none',
                background: colors.canvas,
                paddingTop: spacing.xs,
                paddingBottom: spacing.md,
                overflowY: 'auto',
                paddingInline: spacing.xs,
                scrollbarWidth: 'thin',
                scrollbarColor: 'transparent transparent',
                '&:hover, &:focus-within': { scrollbarColor: `${colors['surface-cream-strong']} transparent` },
                borderInlineEnd: `1px solid ${colors['hairline-soft']}`,
                '& .zhuixun-menu-item-group-title': {
                    color: colors.muted,
                    fontSize: 12,
                    padding: '9px 16px 2px',
                    fontWeight: 500
                },
                '&.settings-page-tab-nav [class*="-menu-item"][role="menuitem"]': {
                    height: 32,
                    lineHeight: '32px',
                    color: colors.body,
                    fontSize: 13,
                    marginBlock: 2,
                    paddingInlineEnd: spacing.xs,
                    '& .zhuixun-menu-title-content': { marginInlineStart: spacing.xs },
                    borderRadius: rounded.lg
                },
                '&.settings-page-tab-nav [class*="-menu-item-selected"][role="menuitem"]': {
                    background: colors['surface-soft'],
                    boxShadow: `inset 0 0 0 1px ${colors.hairline}`,
                    color: colors.ink,
                    fontWeight: 600
                }
            },

            '& .settings-page-form-container': {
                flex: 1,
                minWidth: 0,
                containerType: 'inline-size'
            },
            '& .settings-page-main-panel': {
                height: '100%',
                overflowY: 'auto',
                paddingBlock: 'var(--page-block-inset)',
                scrollbarWidth: 'thin',
                scrollbarColor: `${colors['surface-cream-strong']} transparent`
            },

            '& .settings-page-section': {
                ...formColumn,
                fontSize: 14,
                '& > h1': {
                    margin: '0 0 20px',
                    fontSize: 21,
                    fontWeight: 600,
                    lineHeight: 1.4,
                    color: colors.ink,
                    // 窄窗的分类选择器已显示当前标题，保留标题供读屏导航。
                    '@media (max-width: 760px)': {
                        position: 'absolute',
                        width: 1,
                        height: 1,
                        overflow: 'hidden',
                        clipPath: 'inset(50%)'
                    }
                },
                '& .zhuixun-table-wrapper': {
                    border: `1px solid ${colors.hairline}`,
                    borderRadius: rounded.lg
                },
                '& .zhuixun-table-thead > tr > th': {
                    background: colors['surface-soft'],
                    color: colors.muted,
                    fontWeight: 500,
                    fontSize: 12
                },
                '& .zhuixun-card, & .zhuixun-alert': {
                    borderRadius: rounded.lg
                }
            },

            '& .desktop-preference-control': {
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
                fontSize: 13
            },
            '& .settings-page-preference': {
                paddingBlock: 16,
                '&:first-child': { paddingTop: 0 },
                '& + .settings-page-preference': { borderTop: `1px solid ${colors['hairline-soft']}` },
                '& .zhuixun-radio-group': { display: 'flex', flexWrap: 'wrap', gap: spacing.xs },
                '& .zhuixun-radio-wrapper': { fontSize: 14, color: colors.body }
            },
            '& .settings-page-action-row': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.sm,
                flexWrap: 'wrap',
                '& .settings-page-preference-label': { marginBottom: 0 }
            },

            '& .settings-page-preference-label': {
                marginBottom: spacing.sm,
                fontWeight: 600,
                color: colors.ink
            },

            '& .settings-page-provider-panel .settings-page-toolbar': { justifyContent: 'flex-end' },
            '& .settings-page-toolbar': {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: spacing.sm,
                marginBottom: spacing.lg
            },

            '& .settings-page-hint': {
                color: colors.muted,
                fontSize: typography['body-sm'].fontSize
            },

            '& .settings-page-model-panel': {
                maxWidth: 480
            },

            '& .settings-page-recycle-list': {
                marginInline: 0,
                padding: spacing.md,
                border: `1px solid ${colors.hairline}`,
                borderRadius: rounded.lg,
                background: colors['surface-soft']
            },

            '& .settings-page-active-row': {
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: spacing.sm,
                marginBottom: spacing.lg,
                padding: spacing.md,
                background: colors['surface-soft'],
                borderRadius: rounded.lg
            },

            '& .settings-page-active-label': {
                color: colors.ink,
                fontWeight: 500,
                whiteSpace: 'nowrap'
            },

            '& .settings-page-active-select': {
                flex: 1,
                minWidth: 'min(100%, 200px)'
            },

            '& .settings-page-model-tags': {
                minWidth: 0,
                maxWidth: '100%',
                '& .zhuixun-tag': { maxWidth: '100%', whiteSpace: 'normal', overflowWrap: 'anywhere' },
                display: 'flex',
                flexWrap: 'wrap',
                gap: spacing.xxs
            },

            '& .settings-page-memory-panel': {
                maxWidth: 960
            },

            '& .settings-page-server-card': {
                marginBottom: spacing.md,
                borderRadius: rounded.lg
            },

            '& .settings-page-card-header': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: spacing.xs
            },

            '& .settings-page-card-title': {
                overflowWrap: 'anywhere',
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: spacing.xs,
                minWidth: 0,
                fontFamily: typography['title-sm'].fontFamily,
                fontSize: typography['title-sm'].fontSize,
                fontWeight: typography['title-sm'].fontWeight,
                color: colors.ink
            },

            '& .settings-page-card-meta': {
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: spacing.sm,
                marginTop: spacing.xs,
                color: colors.muted,
                fontSize: typography['body-sm'].fontSize,
                wordBreak: 'break-all'
            },

            '& .settings-page-error': {
                color: colors.error
            },

            '& .settings-page-tool-badge': {
                display: 'inline-flex',
                alignItems: 'center',
                gap: spacing.xxs,
                padding: `${spacing.xxs}px ${spacing.xs}px`,
                background: colors['surface-soft'],
                borderRadius: rounded.xs,
                fontSize: typography['body-sm'].fontSize,
                color: colors.muted
            }
        }
    });
});

export default useStyles;
