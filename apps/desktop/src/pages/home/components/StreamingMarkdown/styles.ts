import { colors, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.stream-md': {
            fontFamily: typography['body-md'].fontFamily,
            fontSize: typography['body-md'].fontSize,
            lineHeight: 1.75,

            minWidth: 0,
            overflowWrap: 'anywhere',
            '& > .x-markdown .markdown-table-scroll': {
                maxWidth: '100%',
                overflowX: 'auto',
                scrollbarWidth: 'thin',
                // 边框跟随滚动容器，横向滚动时左右边线也始终可见。
                borderRadius: 10,
                border: `1px solid ${colors.hairline}`,
                '&:focus-visible': { outlineOffset: -2 },
                '& table': {
                    display: 'table',
                    border: 0,
                    boxShadow: 'none',
                    fontSize: 14,
                    lineHeight: 1.6,
                    borderCollapse: 'separate',
                    borderSpacing: 0,
                    width: 'max-content',
                    maxWidth: 'none',
                    minWidth: '100%',
                    margin: 0
                },
                '& :is(td,th)': {
                    maxWidth: 'min(360px,65vw)',
                    overflowWrap: 'anywhere',
                    whiteSpace: 'normal',
                    padding: '9px 12px',
                    verticalAlign: 'top',
                    border: 0
                },
                '& th:not([align])': { textAlign: 'start' },
                '& th, & tbody tr:not(:last-child) td': { borderBottom: `1px solid ${colors['hairline-soft']}` },
                '& th': { background: colors['surface-soft'], fontWeight: 500, color: colors.ink },
                '& tbody tr:hover td': { background: colors['surface-soft'] }
            },
            '& > .x-markdown-light': {
                '--font-size': '16px',
                '--primary-color': colors.primary,
                '--primary-color-hover': colors['primary-active'],
                '--heading-color': colors.ink,
                '--text-color': colors.body,
                '--border-color': colors.hairline,
                '--line-color': colors.hairline,
                '--light-bg': colors['surface-soft'],
                '--table-head-bg': colors['surface-soft'],
                '--table-body-bg': colors.canvas,
                '--margin-ul-ol': '0 0 12px 12px',
                '--margin-li': '0 0 6px 0',

                '& :is(h1,h2,h3,h4)': { textWrap: 'balance', overflowWrap: 'anywhere', scrollMarginTop: 16 },
                '& p': { textWrap: 'pretty' },
                '& h1, & h2': {
                    fontFamily: typography['heading-serif'],
                    fontSize: 'clamp(20px, 1.8vw, 24px)',
                    lineHeight: 1.35,
                    letterSpacing: '-0.02em'
                },
                '& h2': { fontSize: '20px' },
                '& h3': { fontSize: '17px', lineHeight: 1.45 }
            }
        },

        // 每块各自是一个 .x-markdown 根，主题里的 p:first-child / p:last-child 清零会吃掉块间间距，
        // 这里按原整段渲染的相邻元素间距（1em）补回来
        '&.stream-md > .x-markdown + .x-markdown': {
            marginTop: '1em'
        }
    });
});

export default useStyles;
