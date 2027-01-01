import { colors, rounded, shadows, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css, token }) => {
    return css({
        // 消息区外壳：撑满 ChatArea 剩余高度，承载滚动容器与悬浮的「回到底部」按钮
        '&.chat-transcript': {
            position: 'relative',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column'
        },

        '& .chat-transcript-scroll': {
            position: 'relative',
            containerType: 'inline-size',
            flex: 1,
            minHeight: 0,
            overflow: 'clip',
            overflowAnchor: 'none'
        },
        '& .chat-transcript-scroll:has(.message-list-placeholder)': {
            display: 'grid',
            alignItems: 'safe center',
            overflow: 'auto'
        },
        '& .chat-transcript-inner': {
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            maxWidth: 'calc(var(--chat-column-width) + 2 * var(--chat-gutter))',
            marginInline: 'auto',
            padding: '8px var(--chat-gutter)',
            '&[data-first=true]': { paddingTop: 'var(--page-block-inset)' }
        },
        // 正文 760px，两侧各留 64px。按分栏后的聊天区宽度判断，导航显隐不改变正文排版。
        '& .prompt-nav': {
            display: 'none',
            '@container (min-width: 888px)': { display: 'block' },
            position: 'absolute',
            // 将预览前的 8px 空隙留在按钮内，指针横移到预览时不会提前触发离开。
            right: 'calc((100% + var(--chat-column-width)) / 2 + 16px)',
            top: '50%',
            transform: 'translateY(-50%)',
            zIndex: 1,
            '& button': { border: 0, background: 'transparent', color: token.colorText, cursor: 'pointer' },
            '& .tick': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                width: 40,
                height: 12,
                padding: '0 8px 0 0',
                '&::after': {
                    content: '""',
                    height: 2,
                    width: 9,
                    borderRadius: 999,
                    background: token.colorTextQuaternary,
                    opacity: 0.4,
                    transition: 'width 150ms ease-out, opacity 150ms ease-out',
                    '@media (prefers-reduced-motion: reduce)': { transition: 'none' }
                },
                '&.tick-major::after': { width: 14 },
                '&[aria-current]::after': { width: 20, height: 3, background: token.colorText, opacity: 0.9 },
                '&:hover::after,&:focus-visible::after,&[aria-expanded=true]::after': {
                    width: 24,
                    height: 3,
                    opacity: 1,
                    background: token.colorText
                }
            },
            '& .prompt-preview': {
                position: 'absolute',
                left: '100%',
                width: 'min(280px, 70cqw)',
                display: 'flex',
                flexDirection: 'column',
                '& .prompt-options': { overflowY: 'auto', overscrollBehavior: 'contain' },
                '& .prompt-pages': {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexShrink: 0,
                    '& button': { width: 34, justifyContent: 'center', padding: '3px 0', fontSize: 18 },
                    '& button[aria-disabled=true]': { color: token.colorTextQuaternary, cursor: 'default' }
                },
                padding: 4,
                borderRadius: 12,
                background: token.colorBgElevated,
                boxShadow: token.boxShadowSecondary,
                border: '1px solid ' + token.colorBorderSecondary,
                '& button': {
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 8,
                    padding: '7px 10px',
                    borderRadius: 8,
                    width: '100%',
                    textAlign: 'left',
                    fontSize: 13,
                    lineHeight: '20px',
                    '&:hover,&:focus-visible': { background: token.colorFillTertiary },
                    '& small': { color: token.colorTextTertiary, fontVariantNumeric: 'tabular-nums' },
                    '& span': {
                        display: '-webkit-box',
                        WebkitBoxOrient: 'vertical',
                        WebkitLineClamp: 3,
                        overflow: 'hidden',
                        overflowWrap: 'anywhere'
                    }
                }
            }
        },
        // 搜索框用整行下沿标记输入焦点，保留旁边导航按钮的键盘轮廓。
        '& .transcript-search:has(input:focus)': {
            borderBottomColor: colors.muted,
            '& .zhuixun-input-borderless': { outline: 'none' }
        },
        '& .transcript-search, & .transcript-progress': {
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            flexShrink: 0,
            minWidth: 0,
            width: '100%',
            padding: '5px var(--chat-gutter)',
            color: colors.muted,
            fontSize: 12,
            borderBottom: `1px solid ${colors['hairline-soft']}`,
            '& > span[role=status]': { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' },
            '& .zhuixun-input-affix-wrapper': { minWidth: 0, flex: 1, paddingInline: 4, fontSize: 13 },
            '& .zhuixun-btn': {
                width: 28,
                height: 28,
                color: colors.body,
                '&:disabled': { color: colors['surface-cream-strong'] }
            },
            '@media(max-width:520px)': { paddingInline: 8, gap: 1 }
        },
        '& .transcript-progress': {
            gap: 10,
            paddingBlock: 9,
            '& progress': {
                width: 72,
                height: 5,
                appearance: 'none',
                border: 0,
                borderRadius: 6,
                overflow: 'hidden',
                '&::-webkit-progress-bar': { background: colors['surface-card'] },
                '&::-webkit-progress-value': { background: colors.body }
            },
            '& span:last-child': {
                flex: 1,
                overflow: 'hidden',
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
                color: colors.body
            }
        },
        '& .search-hit .message-item-bubble': {
            outline: `1px solid ${colors.muted}`,
            outlineOffset: 4,
            borderRadius: rounded.md
        },
        '& .chat-transcript-notice': {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: spacing.xs,
            marginTop: spacing.md,
            color: colors.muted,
            fontFamily: typography['body-sm'].fontFamily,
            fontSize: typography['body-sm'].fontSize
        },

        '& .chat-waiting': { marginTop: 0, minHeight: 32, flexShrink: 0, fontVariantNumeric: 'tabular-nums' },
        // 窄窗中悬浮按钮不能挡住计时与停止操作。
        '& .chat-waiting + .chat-transcript-back-bottom': { bottom: spacing.md + 32 },
        // 回到底部：悬浮在滚动区右下角，不参与内容布局
        '& .chat-transcript-back-bottom': {
            position: 'absolute',
            right: spacing.lg,
            bottom: spacing.md,
            zIndex: 2,
            color: colors.body,
            fontSize: 13,
            background: colors['surface-elevated'],
            borderColor: colors.hairline,
            borderRadius: rounded.full,
            boxShadow: shadows.floating
        }
    });
});

export default useStyles;
