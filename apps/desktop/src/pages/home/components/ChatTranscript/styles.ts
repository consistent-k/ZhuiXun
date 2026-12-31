import { colors, rounded, shadows, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        // 消息区外壳：撑满 ChatArea 剩余高度，承载滚动容器与悬浮的「回到底部」按钮
        '&.chat-transcript': {
            position: 'relative',
            flex: 1,
            minHeight: 0,
            display: 'flex',
            flexDirection: 'column'
        },

        // 真正的滚动容器（ref 交给 use-stick-to-bottom）
        '& .chat-transcript-scroll': {
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            scrollbarWidth: 'none',
            '&::-webkit-scrollbar': { display: 'none' },
            // 横向溢出裁掉而不是出滚动条：流式中表格撑宽时不会让垂直滚动区抖动
            overflowX: 'clip',
            // 关闭浏览器原生滚动锚定：跟随位置统一由弹簧动画管理，避免两套机制互相修正
            overflowAnchor: 'none',
            '&:focus-visible': { outlineOffset: -2 }
        },

        // 内容包裹层（ref 交给 use-stick-to-bottom 的 ResizeObserver）
        '& .chat-transcript-inner': {
            minHeight: '100%',
            display: 'flex',
            flexDirection: 'column',
            width: '100%',
            maxWidth: 'calc(var(--chat-column-width) + 2 * var(--chat-gutter))',
            marginInline: 'auto',
            padding: `${spacing.sm}px var(--chat-gutter)`,
            '&:not(:has(.message-list-placeholder))': { paddingTop: 'var(--page-block-inset)' }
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
        '& .chat-history-newer': { paddingBottom: 48, textAlign: 'center' },
        '& .chat-history-earlier': {
            textAlign: 'center',
            paddingBlock: spacing.sm,
            marginBottom: spacing.md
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
