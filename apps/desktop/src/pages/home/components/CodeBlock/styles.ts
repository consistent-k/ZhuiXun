import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.chat-code': {
            border: `1px solid ${colors.hairline}`,
            borderRadius: rounded.lg,
            overflow: 'hidden',
            '& .chat-code-toolbar': {
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '3px 8px 3px 14px',
                background: colors['surface-soft'],
                color: colors.muted,
                fontSize: 12,
                '& > span': {
                    flex: 1,
                    minWidth: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                },
                '& button': { height: 28, fontSize: 12, color: colors.body },
                '& button[aria-pressed=true]': { background: colors['surface-card'], color: colors.ink }
            },
            '&.chat-code-wrap .zhuixun-codeHighlighter-code :is(pre,code,span)': {
                whiteSpace: 'pre-wrap !important',
                overflowWrap: 'anywhere',
                wordBreak: 'normal'
            },
            '& .zhuixun-codeHighlighter-header': {
                padding: '4px 12px',
                background: colors['surface-soft'],
                color: colors.muted
            },
            '& .zhuixun-codeHighlighter-header-title': { fontSize: 12, fontWeight: 500 },
            // Markdown 的行内代码规则也会命中高亮组件内的 code，块级代码只在外层保留一次留白。
            '& .zhuixun-codeHighlighter-code': {
                background: colors.canvas,
                border: 0,
                overflowX: 'auto',
                '& .token.keyword, & .token.tag, & .token.operator': { color: colors.primary },
                '& .token.string, & .token.attr-value': { color: colors.success },
                '& .token.number, & .token.boolean, & .token.function': { color: colors.warning },
                '& .token.comment, & .token.punctuation': { color: colors.muted },
                padding: '12px 14px',
                '& pre, & code': {
                    whiteSpace: 'pre',
                    color: colors.body,
                    fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
                    background: 'transparent !important',
                    margin: '0 !important',
                    padding: '0 !important',
                    border: 0,
                    fontSize: 13,
                    lineHeight: 1.7
                }
            }
        },

        // Mermaid 图形容器：限制在气泡宽度内，横向溢出可滚动（大图不撑破布局，配合组件自带缩放）
        '&.mermaid-code-block': {
            margin: `${spacing.xs}px 0`,
            border: `1px solid ${colors.hairline}`,
            borderRadius: rounded.md,
            overflow: 'auto',
            background: colors.canvas,
            maxWidth: '100%'
        },

        '&.svg-code-block': {
            margin: `${spacing.xs}px 0`,
            border: `1px solid ${colors.hairline}`,
            borderRadius: rounded.md,
            overflow: 'hidden',
            background: colors.canvas,

            '& .svg-code-block-toolbar': {
                padding: `${spacing.xxs}px ${spacing.xs}px`,
                borderBottom: `1px solid ${colors['hairline-soft']}`,
                background: colors['surface-soft']
            },

            '& .svg-code-block-badge': {
                fontFamily: typography['caption-uppercase'].fontFamily,
                fontSize: typography['caption-uppercase'].fontSize,
                letterSpacing: typography['caption-uppercase'].letterSpacing,
                color: colors.muted
            },

            '& .svg-code-block-preview': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: spacing.md,
                // 棋盘格底纹：透明背景的 SVG 也能看清边界
                backgroundColor: colors['surface-card'],
                backgroundImage:
                    'linear-gradient(45deg, color-mix(in srgb, var(--color-ink) 6%, transparent) 25%, transparent 25%),' +
                    'linear-gradient(-45deg, color-mix(in srgb, var(--color-ink) 6%, transparent) 25%, transparent 25%),' +
                    'linear-gradient(45deg, transparent 75%, color-mix(in srgb, var(--color-ink) 6%, transparent) 75%),' +
                    'linear-gradient(-45deg, transparent 75%, color-mix(in srgb, var(--color-ink) 6%, transparent) 75%)',
                backgroundSize: '16px 16px',
                backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0',

                '& img': {
                    maxWidth: '100%',
                    maxHeight: 320,
                    objectFit: 'contain'
                }
            },

            // 源码视图直接用 CodeHighlighter，去掉它的圆角以贴合外层容器
            '& .svg-code-block-source': {
                borderRadius: 0
            }
        }
    });
});

export default useStyles;
