import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

import { rowGap, rowHeight } from './conversation-layout';

const useStyles = createStyles(({ css }) => {
    return css({
        // 子菜单挂在 body，项目多时必须在菜单内滚动，否则靠上的目标会被窗口裁掉。
        '&.sidebar-move-menu ul': {
            maxHeight: 'min(360px, 50vh)',
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            scrollbarWidth: 'thin',
            '& .zhuixun-dropdown-menu-title-content': {
                maxWidth: 240,
                // 抽屉宽度最多 320px，左侧还要给父菜单及两层内边距留位。
                '@media (max-width: 760px)': {
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    maxWidth: 'clamp(48px, calc(100vw - 260px), 84px)',
                    whiteSpace: 'normal',
                    overflowWrap: 'anywhere'
                },
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
            }
        },
        '&.sidebar': {
            width: 'clamp(248px, 21vw, 288px)',
            '@media (max-width: 760px)': { width: '100%', height: '100%', minHeight: 0 },
            flex: 'none',
            display: 'flex',
            flexDirection: 'column',
            background: `color-mix(in srgb, ${colors['surface-soft']} 65%, ${colors.canvas})`,
            borderRight: `1px solid ${colors['hairline-soft']}`,

            // 品牌区
            // 自定义顶栏(Electron)：品牌区兼作窗口拖拽区；mac 下 platform-darwin 额外顶部让位，
            // 让浮在左上角的红绿灯有空间、不压住 logo/文字。
            '& .sidebar-brand': {
                padding: '16px 21px 12px',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                WebkitAppRegion: 'drag',
                userSelect: 'none'
            },

            // mac 自定义顶栏：顶部让位红绿灯(trafficLightPosition y≈12，按钮高≈14 → 居中到 ~40px 条内)
            '&.platform-darwin .sidebar-brand': {
                paddingTop: 40
            },

            '& .sidebar-brand-mark': {
                width: 26,
                height: 26,
                flex: 'none',
                borderRadius: rounded.lg
            },

            '& .sidebar-brand-text': {
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                overflow: 'hidden'
            },

            '& .sidebar-brand-name': {
                fontSize: 16,
                fontWeight: 600,
                color: colors.ink,
                lineHeight: 1.2,
                letterSpacing: '-0.02em'
            },

            '& .sidebar-nav': {
                padding: `${spacing.xxs}px ${spacing.sm}px ${spacing.sm}px`,
                display: 'flex',
                flexDirection: 'column',
                gap: 2
            },

            '& .sidebar-nav-row': {
                width: '100%',
                height: 'auto',
                minWidth: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-start',
                gap: 10,
                minHeight: 36,
                padding: `0 ${spacing.sm}px`,
                border: 'none',
                borderRadius: 10,
                background: 'transparent',
                color: colors['body-strong'],
                fontFamily: 'inherit',
                fontSize: 14,
                fontWeight: 400,
                textAlign: 'left',
                cursor: 'pointer',
                transition:
                    'background-color var(--motion-fast) var(--motion-ease), color var(--motion-fast) var(--motion-ease)',
                '&:hover': {
                    background: colors['surface-card']
                },
                '&:active': { background: colors.hairline }
            },

            '& .sidebar-nav-row--active': {
                background: colors['surface-card'],
                color: colors.ink,
                fontWeight: 600
            },

            '& .sidebar-nav-icon': {
                flex: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 16,
                width: 20,
                color: colors.body
            },

            '& .sidebar-nav-label': {
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
            },

            '& .sidebar-nav-badge': {
                flex: 'none',
                minWidth: 18,
                height: 18,
                padding: '0 5px',
                borderRadius: 9,
                background: colors.primary,
                color: colors['on-primary'],
                fontSize: 10,
                fontWeight: 600,
                lineHeight: '18px',
                textAlign: 'center'
            },

            '& .sidebar-nav-tag': {
                flex: 'none',
                padding: '1px 6px',
                borderRadius: rounded.sm,
                background: colors['surface-card'],
                color: colors.muted,
                fontSize: 10,
                fontWeight: 600,
                letterSpacing: '0.5px'
            },

            '& .sidebar-nav-hint': {
                flex: 'none',
                color: colors['muted-soft'],
                fontSize: 12
            },

            // ---- 项目与会话区 ----
            '& .sidebar-section': {
                // 为搜索退出后返回按钮的键盘焦点环留出空间，避免被分区裁切。
                padding: `${spacing.xxs}px ${spacing.sm}px ${spacing.xs}px`,
                minHeight: 0,
                flex: 1,
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column'
            },

            '& .sidebar-section-header': {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: spacing.xxs,
                borderTop: `1px solid ${colors.hairline}`,
                padding: '12px 4px 0 10px'
            },

            '& .sidebar-section-actions': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xxs,
                '& button': {
                    width: 28,
                    height: 28,
                    color: colors.muted
                }
            },

            '& .sidebar-section-title, & .sidebar-subsection-title': {
                fontSize: 12,
                fontWeight: 500,
                color: colors.muted
            },

            '& .sidebar-subsection-title': {
                margin: '16px 10px 8px'
            },

            '& .sidebar-conv-title mark': {
                color: colors['body-strong'],
                background: `color-mix(in srgb, ${colors.primary} 17%, transparent)`,
                borderRadius: 3
            },
            '& .sidebar-search-count': {
                fontSize: 12,
                color: colors.muted,
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums'
            },
            '& .sidebar-search': {
                marginBlock: '4px 8px',
                minHeight: 34,
                paddingInline: 10,
                borderRadius: rounded.lg,
                background: colors['surface-elevated'],
                '&:focus-within': {
                    borderColor: `color-mix(in srgb, ${colors.primary} 34%, ${colors.hairline})`,
                    boxShadow: `0 0 0 3px color-mix(in srgb, ${colors.primary} 6%, transparent)`
                },
                '& input': { fontSize: 13 },
                '& .anticon-search': { color: colors.muted, marginRight: 4 }
            },

            '& .sidebar-conversations': {
                flex: 1,
                overflowY: 'auto',
                overflowX: 'hidden',
                scrollbarWidth: 'thin',
                scrollbarColor: 'transparent transparent',
                '&:hover, &:focus-within': { scrollbarColor: `${colors['surface-cream-strong']} transparent` }
            },

            '& .sidebar-groups': {
                // 组件会追加哈希类，按独立类名匹配，避免默认内边距挤压会话标题。
                '& .zhuixun-collapse-header': {
                    padding: `4px ${spacing.xs}px !important`,
                    minHeight: 34,
                    transition: 'background-color var(--motion-fast) var(--motion-ease)',
                    borderRadius: 10,
                    '&:hover': { background: colors['surface-card'] },
                    alignItems: 'center !important'
                },
                '& .zhuixun-collapse-title': {
                    minWidth: 0
                },
                '& .zhuixun-collapse-expand-icon': {
                    marginInlineEnd: spacing.xs,
                    color: colors.muted,
                    '& .anticon': { fontSize: 10 }
                },
                '& .zhuixun-collapse-body': {
                    padding: '0 !important'
                },
                '& [class*="-collapse-item"]': {
                    borderBottom: 'none !important'
                },
                '& .zhuixun-conversations': {
                    padding: 0,
                    gap: rowGap
                },
                '& [class*="-conversations-item"]:has(.sidebar-conv-label)': {
                    minHeight: rowHeight,
                    height: rowHeight,
                    paddingInline: '20px 10px',
                    '&:hover': { background: colors['surface-card'] },
                    borderRadius: 10,
                    transition:
                        'background-color var(--motion-fast) var(--motion-ease), box-shadow var(--motion-fast) var(--motion-ease)'
                },
                '& [class*="-conversations-item"] > :has(> .sidebar-conv-label)': {
                    alignSelf: 'stretch',
                    fontSize: 13
                }
            },

            '& .sidebar-group-label': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                color: colors.body,
                fontSize: 13,
                fontWeight: 500,
                '& .anticon': { fontSize: 15, color: colors.muted },
                overflow: 'hidden'
            },

            // 收件箱图形在 SVG 内的左右留白比文件夹更大，放大绘制尺寸以对齐视觉宽度。
            '& .sidebar-group-inbox-icon > svg': {
                transform: 'scale(1.2)'
            },

            '& .sidebar-group-name': {
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
            },

            '& .sidebar-group-actions': {
                display: 'flex',
                alignItems: 'center',
                flexShrink: 0,
                gap: 0,
                '& button': { width: 24, height: 24, fontSize: 14 },
                '& .anticon-plus, & .anticon-edit': { color: colors.muted },
                paddingLeft: spacing.xxs,
                color: colors.muted
            },

            '& .sidebar-list-status': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                padding: spacing.xs,
                color: colors.muted,
                fontSize: typography.caption.fontSize
            },

            '& .sidebar-group-empty': {
                padding: `${spacing.xxs}px 20px ${spacing.xs}px`,
                color: colors['muted-soft'],
                fontSize: 12
            },

            '& .sidebar-conv-label': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                height: '100%',
                overflow: 'hidden'
            },

            '& .sidebar-new-draft': {
                justifyContent: 'flex-start',
                textAlign: 'left',
                gap: spacing.xs,
                color: colors.body
            },

            '& .sidebar-conv-draft': {
                flex: 'none',
                color: colors.primary,
                fontSize: 12,
                fontWeight: 500
            },

            '& .sidebar-conv-title': {
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
            },

            '& .sidebar-conv-state': {
                flex: 'none',
                color: colors.primary,
                fontSize: 13,
                '&.is-waiting, &.is-stopped': { color: colors.warning },
                '&.is-failed': { color: colors.error }
            },

            '& [class*="-conversations-item-active"]:has([aria-current="true"])': {
                background: colors['surface-elevated'],
                boxShadow: `inset 0 0 0 1px ${colors.hairline}`,
                '& .sidebar-conv-title': { color: colors.ink, fontWeight: 600 }
            },

            // 日期和省略号共用网格单元，触发器撑满会话行高度，鼠标移入右侧留白也能打开菜单。
            '& .sidebar-conv-meta': {
                flex: 'none',
                alignSelf: 'stretch',
                display: 'inline-grid',
                alignItems: 'center',
                justifyItems: 'end',
                padding: 0,
                border: 0,
                background: 'transparent',
                cursor: 'pointer'
            },

            '& .sidebar-conv-meta > *': {
                gridArea: '1 / 1'
            },

            '& .sidebar-conv-time': {
                color: colors.muted,
                fontSize: 11,
                fontVariantNumeric: 'tabular-nums',
                lineHeight: 1,
                whiteSpace: 'nowrap',
                transition: 'opacity var(--motion-fast) var(--motion-ease)'
            },

            '& .sidebar-conv-menu-icon': {
                color: colors.muted,
                fontSize: 22,
                transition: 'opacity var(--motion-fast) var(--motion-ease)'
            },

            // 菜单展开时鼠标可以移到弹层，行内仍显示省略号。
            '@media (hover: hover)': {
                '& [class*="-conversations-item"]:hover .sidebar-conv-time, & .sidebar-conv-meta:is(:focus-visible, .sidebar-conv-menu-open) .sidebar-conv-time':
                    {
                        opacity: 0
                    },
                '& [class*="-conversations-item"]:not(:hover) .sidebar-conv-meta:not(:focus-visible, .sidebar-conv-menu-open) .sidebar-conv-menu-icon':
                    {
                        opacity: 0
                    }
            },
            '@media (hover: none)': {
                '& .sidebar-conv-meta': { columnGap: spacing.xxs },
                '& .sidebar-conv-menu-icon': { gridColumn: 2 }
            },

            '& .sidebar-footer': {
                marginInline: spacing.sm,
                paddingBlock: spacing.xs,
                borderTop: `1px solid ${colors.hairline}`
            }
        }
    });
});

export default useStyles;
