import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '@keyframes message-item-blink': {
            '50%': {
                opacity: 0
            }
        },

        // 命令展开内容 Popover 经 portal 渲染在 body 下，不在 .message-item 内，单独挂同一 class 根
        '&.message-item-command-popover .message-item-command-expanded': {
            margin: 0,
            maxWidth: 480,
            maxHeight: 320,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontFamily: typography.code.fontFamily,
            fontSize: typography['body-sm'].fontSize,
            color: colors['body-strong']
        },

        '&.message-item .message-item-attachment-warning': {
            color: colors.warning,
            fontSize: typography['body-sm'].fontSize,
            lineHeight: 1.6,
            marginBottom: spacing.sm,
            overflowWrap: 'anywhere'
        },

        '&.message-item': {
            display: 'flex',
            minWidth: 0,

            '&.message-item--user': {
                marginLeft: 'auto',
                maxWidth: '100%',
                '& .message-item-main': {
                    alignItems: 'center',
                    flexDirection: 'row-reverse',
                    flexWrap: 'wrap',
                    gap: '4px 8px'
                },
                '& .message-item-author': { width: '100%', justifyContent: 'flex-end' },
                '& .message-item-actions': { margin: 0 },
                '& .message-item-bubble': { maxWidth: 'min(100%, 620px)' }
            },

            '&.is-editing': {
                width: '100%',
                maxWidth: '100%',
                '& .message-item-main, & .message-item-bubble': { width: '100%', maxWidth: '100%' },
                '& .message-item-bubble.message-item-bubble--user': { background: 'transparent', padding: 0, border: 0 }
            },
            '& .reply-edit-controls, & .reply-versions': {
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                color: colors.muted,
                fontSize: 12,
                fontWeight: 400,
                fontVariantNumeric: 'tabular-nums',
                '& button': { fontSize: 12 }
            },
            '& .reply-edit-controls': {
                marginTop: 8,
                flexWrap: 'wrap',
                justifyContent: 'flex-end',
                '& span:first-child': { whiteSpace: 'normal' },
                '& > span': { marginRight: 'auto' }
            },
            '& .reply-versions button': {
                height: 24,
                minWidth: 24,
                width: 'auto',
                paddingInline: 4,
                color: colors.body,
                '&:disabled': { color: colors['surface-cream-strong'] }
            },
            '& .reply-version-question': {
                fontSize: 13,
                whiteSpace: 'pre-wrap',
                color: colors.muted,
                borderLeft: `2px solid ${colors.hairline}`,
                paddingLeft: 12,
                marginBottom: 10
            },
            '&.message-item--assistant': {
                '& .message-item-main': {
                    flex: 1
                }
            },

            '& .message-item-main': {
                display: 'flex',
                flexDirection: 'column',
                minWidth: 0,
                maxWidth: '100%'
            },

            // 保留读屏角色信息，普通消息不会因重复署名多占一行。
            '& .message-item-author-hidden': {
                position: 'absolute',
                width: 1,
                height: 1,
                overflow: 'hidden',
                clipPath: 'inset(50%)'
            },
            '& .reply-versions': { marginBottom: 8 },
            '& .message-item-author': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                marginBottom: spacing.xs,
                color: colors.ink,
                fontSize: typography['body-sm'].fontSize,
                fontWeight: 600
            },

            '& .message-item-bubble': {
                lineHeight: 1.6,
                fontFamily: typography['body-md'].fontFamily,
                fontSize: 15,
                minWidth: 0,
                overflowWrap: 'break-word',

                '&.message-item-bubble--user': {
                    // 右对齐的气泡会按长串的固有宽度向左溢出，换行机会需参与最小宽度计算。
                    boxSizing: 'border-box',
                    overflowWrap: 'anywhere',
                    padding: '9px 15px',
                    borderRadius: 18,
                    border: `1px solid ${colors['hairline-soft']}`,
                    background: colors['surface-soft'],
                    color: colors.ink,
                    whiteSpace: 'pre-wrap'
                },

                '&.message-item-bubble--assistant': {
                    color: colors['body-strong'],
                    '& > * + .stream-md, & > .stream-md + .activity-group': { marginTop: 10 },
                    '& > .activity-group + .activity-group': { marginTop: 4 },

                    '& > p:last-child': {
                        marginBottom: 0
                    }
                }
            },

            // 提问操作与气泡同行，答复操作复用轮间留白，悬停时不挤动下方正文。
            '& .message-item-actions': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xxs,
                flexWrap: 'wrap',
                marginTop: 4,
                marginInlineStart: -5,
                opacity: 0,
                pointerEvents: 'none',
                transition: 'opacity var(--motion-fast) var(--motion-ease)'
            },

            // 重试与复制、回滚共用紧凑尺寸，避免使用主题默认的 32px 小按钮撑大消息操作。
            '& .message-item-action-btn': {
                height: 26,
                minWidth: 26,
                borderRadius: rounded.pill,
                paddingInline: 5,
                fontSize: 12,
                fontWeight: 400,
                gap: spacing.xxs,
                color: colors.muted,
                '&:hover': { color: colors.body, background: colors['surface-soft'] }
            },

            '&.is-latest-reply .message-item-actions, &:hover .message-item-actions, &:focus-within .message-item-actions':
                {
                    opacity: 1,
                    pointerEvents: 'auto'
                },

            '& .message-item-no-answer': { color: colors.muted, fontSize: 14, marginTop: 6 },

            // 单独的光标元素会落在块级 Markdown 下一行，流结束后整行消失会造成滚动跳动。
            '& .is-writing > .stream-md:last-child > .x-markdown:last-child > p:last-child::after': {
                content: '" "',
                display: 'inline-block',
                width: 2,
                height: '1em',
                marginLeft: 2,
                verticalAlign: 'text-bottom',
                background: colors.primary,
                animation: 'message-item-blink 1s steps(2) infinite'
            },

            '& .message-item-command-tag': {
                display: 'inline-flex',
                marginRight: spacing.xs,
                cursor: 'pointer'
            },

            '& .message-item-attachments': {
                display: 'flex',
                flexWrap: 'wrap',
                gap: spacing.xs,
                marginBottom: spacing.xs,

                '& .message-item-image-link': {
                    display: 'inline-flex',
                    maxWidth: '100%'
                },

                '& .message-item-image': {
                    maxWidth: 'min(240px, 100%)',
                    maxHeight: 240,
                    borderRadius: rounded.md,
                    objectFit: 'cover'
                },

                '&:last-child': { marginBottom: 0 },
                '& .workspace-file-reference': {
                    display: 'inline-flex',
                    alignItems: 'center',
                    maxWidth: '100%',
                    overflowWrap: 'anywhere',
                    gap: spacing.xs,
                    padding: '2px 4px 2px 10px',
                    border: `1px solid ${colors.hairline}`,
                    borderRadius: rounded.lg,
                    background: colors['surface-elevated'],
                    color: colors.body,
                    fontSize: 13,
                    '& button': { flexShrink: 0 }
                }
            },

            '& .stream-md': {
                fontSize: 15,
                lineHeight: 1.65,
                overflowWrap: 'anywhere',
                '& > .x-markdown': {
                    '--font-size': '15px',
                    '--text-color': colors['body-strong'],
                    lineHeight: 1.65,
                    '--margin-li': '0 0 4px',
                    '--margin-block': '0 0 12px',
                    '--table-margin': '0 0 12px',
                    '--td-th-padding': '8px 14px',
                    '--cite-bg': colors['surface-soft'],
                    '--cite-hover-bg': colors['surface-soft'],
                    '& + .x-markdown': { marginTop: 8 },
                    '& h1, & h2, & h3': {
                        fontFamily: 'inherit',
                        fontWeight: 600,
                        lineHeight: 1.45,
                        letterSpacing: 'normal'
                    },
                    '& h1': { fontSize: 21 },
                    '& h2': { fontSize: 19 },
                    '& h3': { fontSize: 17 },
                    '& strong': { color: colors.ink },
                    '& blockquote': {
                        borderLeft: '2px solid ' + colors['surface-cream-strong'],
                        borderRadius: '0 10px 10px 0',
                        background: colors['surface-soft'],
                        padding: '10px 14px',
                        color: colors.body
                    },
                    '& code': {
                        fontFamily: typography.code.fontFamily,
                        fontSize: '0.9em',
                        border: 0,
                        borderRadius: 6,
                        marginInline: 0
                    }
                }
            },

            '@media (hover: none)': {
                '& .message-item-actions': {
                    opacity: 1,
                    pointerEvents: 'auto'
                }
            },

            '@media (prefers-reduced-motion: reduce)': {
                '& .is-writing > .stream-md:last-child > .x-markdown:last-child > p:last-child::after': {
                    animation: 'none'
                }
            }
        }
    });
});

export default useStyles;
