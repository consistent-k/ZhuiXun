import { colors, listPageInset, spacing } from '@/theme/tokens';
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
            '& .page-tabs-header': {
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
                '@container (max-width: 420px)': {
                    '& .skills-market-label': { display: 'none' },
                    '& .skills-market-link': { width: 32, padding: 0, fontSize: 16 }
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
                    flex: '1 1 200px'
                },
                // 统一筛选器的换行时机，避免切换标签页时卡片跳动。
                '@container (max-width: 480px)': {
                    '& .zhuixun-input-affix-wrapper': { maxWidth: 'none', flexBasis: '100%' }
                }
            },
            '& .skill-panel-content, & .connector-panel, & .agents': {
                // 以标签页宽度计算内容边线，滚动条占用右侧留白，避免列表比固定工具栏窄一截。
                paddingInline: 'var(--extension-inset) 0',
                '& > :not(.zhuixun-drawer)': { width: 'calc(100cqi - 2 * var(--extension-inset))' },
                scrollbarWidth: 'thin',
                scrollbarColor: `${colors['surface-cream-strong']} transparent`
            }
        }
    });
});

export default useStyles;
