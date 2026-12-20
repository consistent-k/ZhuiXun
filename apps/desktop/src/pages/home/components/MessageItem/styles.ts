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
                '& .message-item-author': {
                    position: 'absolute',
                    clipPath: 'inset(50%)',
                    width: 1,
                    height: 1
                },
                maxWidth: '84%',

                // 用户侧气泡与操作条靠右对齐、宽度随内容收缩
                '& .message-item-main': {
                    alignItems: 'flex-end'
                },

                '& .message-item-actions': {
                    justifyContent: 'flex-end'
                }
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
                '& span:first-child:not(.anticon)': { whiteSpace: 'normal' },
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
                    maxWidth: '100%',
                    boxSizing: 'border-box',
                    overflowWrap: 'anywhere',
                    padding: '10px 16px',
                    borderRadius: 18,
                    border: `1px solid ${colors['hairline-soft']}`,
                    background: colors['surface-soft'],
                    color: colors.ink,
                    whiteSpace: 'pre-wrap'
                },

                '&.message-item-bubble--assistant': {
                    color: colors.body,

                    '& > .stream-md:not(:first-child)': {
                        marginTop: spacing.md
                    },

                    '& > p:last-child': {
                        marginBottom: 0
                    }
                }
            },

            // 操作条（复制、编辑、重新生成和回滚）：常驻占位（高度恒定）使每条消息结构一致，消息间距由此均匀；
            // 不用绝对定位——那会悬浮到下一层消息上。默认透明且不接收点击，悬停本条消息或
            // 内部获焦（Popconfirm 展开）时淡入。放在气泡下方画布背景上，对比度正常。
            '& .message-item-actions': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xxs,
                minHeight: 26,
                flexWrap: 'wrap',
                marginTop: spacing.xxs,
                marginBottom: -spacing.xs,
                opacity: 0,
                pointerEvents: 'none',
                transition: 'opacity var(--motion-fast) var(--motion-ease)'
            },

            // 重试与复制、回滚共用紧凑尺寸，避免使用主题默认的 32px 小按钮撑大消息操作。
            '& .message-item-action-btn': {
                height: 26,
                borderRadius: rounded.pill,
                paddingInline: spacing.xs,
                fontSize: 12,
                fontWeight: 400,
                gap: spacing.xxs,
                color: colors.muted,
                '&:hover': { color: colors.body, background: colors['surface-soft'] }
            },

            '&:hover .message-item-actions, &:focus-within .message-item-actions': {
                opacity: 1,
                pointerEvents: 'auto'
            },

            '& .message-item-cursor': {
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
                lineHeight: 1.75,
                overflowWrap: 'anywhere',
                '& > .x-markdown': {
                    '--font-size': '15px',
                    '--margin-block': '0 0 12px',
                    '--table-margin': '0 0 12px',
                    '--td-th-padding': '8px 14px',
                    '--cite-bg': colors['surface-soft'],
                    '--cite-hover-bg': colors['surface-soft'],
                    '& + .x-markdown': { marginTop: 12 },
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
                '& .message-item-cursor': {
                    animation: 'none'
                }
            }
        }
    });
});

export default useStyles;
