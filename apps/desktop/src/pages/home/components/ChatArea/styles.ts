import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.chat-area': {
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            background: colors.canvas,
            minWidth: 0,
            // 内嵌分栏中允许聊天区收缩，让长消息在列表内滚动。
            minHeight: 0,
            '--chat-column-width': '760px',
            '--chat-gutter': 'clamp(16px, 2vw, 24px)',

            '&:has(.message-list-placeholder) .chat-transcript-inner': {
                justifyContent: 'safe center'
            },

            '& .chat-area-workspace': {
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0,
                minWidth: 0
            },

            '& .chat-area-composer': {
                flexShrink: 0,
                minWidth: 0
            },

            '@media (min-width: 1460px)': {
                '& .chat-area-workspace:has(> .approval-dock--question)': {
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 1fr) 360px',
                    gridTemplateRows: 'minmax(0, 1fr) auto',
                    '--chat-gutter': '24px',

                    '& > .approval-dock': {
                        gridColumn: 2,
                        gridRow: '1 / 3',
                        maxHeight: 'none',
                        padding: spacing.md,
                        borderLeft: `1px solid ${colors.hairline}`,
                        background: colors['surface-soft']
                    },

                    '& > .chat-area-composer': {
                        gridColumn: 1,
                        gridRow: 2
                    }
                }
            },

            // 后台提示参与标题栏布局，避免悬浮在输入框上方遮挡发送按钮。
            '& .chat-area-header': {
                flexWrap: 'wrap',
                '& > button': { width: 32, height: 32, borderRadius: 10 }
            },
            '& .chat-area-heading': {
                display: 'flex',
                alignItems: 'center',
                minWidth: 0,
                flex: '1 1 76px',
                flexWrap: 'wrap',
                gap: spacing.xs
            },
            '& .home-page-background-streams': {
                ...typography.caption,
                display: 'inline-flex',
                alignItems: 'center',
                gap: spacing.xs,
                whiteSpace: 'nowrap',
                padding: '4px 8px',
                background: colors['surface-soft'],
                borderRadius: rounded.pill,
                color: colors.body
            },

            // 右侧操作区：风格 + 归属靠右排列
            '& .chat-find-btn': {
                WebkitAppRegion: 'no-drag',
                color: colors.muted,
                '&[aria-expanded=true]': { color: colors.ink, background: colors['surface-card'] }
            },
            '& .chat-area-actions': {
                marginLeft: 'auto',
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                maxWidth: '100%',
                flexWrap: 'wrap',
                '&:empty': { display: 'none' }
            },

            '& .chat-area-persona, & .chat-area-project': {
                display: 'flex',
                alignItems: 'center',
                paddingInlineStart: 10,
                minWidth: 0,
                maxWidth: '100%',
                height: 32,
                fontSize: 14,
                color: colors.muted,
                borderRadius: rounded.lg,
                background: colors['surface-soft'],
                WebkitAppRegion: 'no-drag',
                '&:hover': { background: colors['surface-card'] },
                '&:focus-within': { boxShadow: `0 0 0 1px ${colors.primary}` },
                '& .zhuixun-select': { minWidth: 0, maxWidth: 144, fontSize: 12, color: colors.body },
                '& .zhuixun-select-suffix': { fontSize: 10 },
                '@media (max-width: 560px)': {
                    '& .zhuixun-select': { maxWidth: 120 }
                }
            }
        }
    });
});

export default useStyles;
