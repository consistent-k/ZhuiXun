import { colors, listPageInset, rounded, spacing } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.skills-page': {
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            height: '100dvh',
            background: colors.canvas,

            '--extension-inset': listPageInset('100cqi'),
            '& .skills-page-header': {
                '& .skills-market-link': {
                    marginInlineStart: 'auto',
                    height: 32,
                    paddingInline: 10,
                    borderRadius: 10,
                    color: colors.body,
                    fontSize: 13,
                    fontWeight: 500,
                    '&:hover': { background: colors['surface-soft'], color: colors.ink }
                },
                '@media (max-width: 480px)': {
                    '& .skills-market-label': { display: 'none' },
                    '& .skills-market-link': { width: 32, padding: 0, fontSize: 16 },
                    '& > button': { width: 32, height: 32 }
                }
            },
            '& .skill-panel-filters, & .connector-catalog-tools': {
                display: 'flex',
                gap: spacing.sm,
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                '& .zhuixun-input-affix-wrapper': {
                    width: '100%',
                    maxWidth: 360,
                    flex: '1 1 200px',
                    height: 36,
                    borderRadius: rounded.lg,
                    background: colors['surface-soft'],
                    borderColor: 'transparent',
                    '&:focus-within': { borderColor: colors.muted, boxShadow: 'none' },
                    '& .anticon-search': { color: colors.muted, marginRight: 4 },
                    '& input': { fontSize: 13 }
                },
                // 统一筛选器的换行时机，避免切换标签页时卡片跳动。
                '@container (max-width: 480px)': {
                    '& .zhuixun-input-affix-wrapper': { maxWidth: 'none', flexBasis: '100%' }
                }
            },
            '& .skill-panel-content, & .connector-panel': {
                // 以标签页宽度计算内容边线，滚动条占用右侧留白，避免列表比固定工具栏窄一截。
                paddingInline: 'var(--extension-inset) 0',
                '& > *': { width: 'calc(100cqi - 2 * var(--extension-inset))' },
                scrollbarWidth: 'thin',
                scrollbarColor: `${colors['surface-cream-strong']} transparent`
            },

            '& .skills-page-tabs': {
                flex: 1,
                minHeight: 0,
                containerType: 'inline-size',
                // 标签位于可拖拽标题栏内，保留原生 Tab 的点击及键盘导航。
                '& .skills-page-header .zhuixun-tabs-nav': {
                    WebkitAppRegion: 'no-drag',
                    margin: 0,
                    minWidth: 0,
                    '&::before, & .zhuixun-tabs-ink-bar': { display: 'none' },
                    '& .zhuixun-tabs-tab': {
                        justifyContent: 'center',
                        minWidth: 72,
                        height: 34,
                        padding: '0 14px',
                        borderRadius: 10,
                        fontSize: 14,
                        fontWeight: 500,
                        color: colors.muted,
                        '&:hover': { color: colors.ink, background: colors['surface-soft'] }
                    },
                    '& .zhuixun-tabs-tab-active': {
                        background: colors['surface-card'],
                        '& .zhuixun-tabs-tab-btn': { color: colors.ink, fontWeight: 600, textShadow: 'none' }
                    },
                    '@media (max-width: 480px)': {
                        '& .zhuixun-tabs-tab': { minWidth: 56, paddingInline: 8, fontSize: 13 }
                    }
                },
                // antd 6 的标签页由 body-holder、body 和 role=tabpanel 组成。
                // 限制这三层的高度，让技能列表或连接器面板保有自己的滚动区。
                '& > .zhuixun-tabs-body-holder': { minHeight: 0, overflow: 'hidden' },
                '& .skills-page-tab-body, & .skills-page-tab-content': { height: '100%' },
                '& .skills-page-tab-content:not([aria-hidden="true"])': {
                    display: 'flex',
                    flexDirection: 'column'
                }
            }
        }
    });
});

export default useStyles;
