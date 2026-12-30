import { colors, rounded, shadows, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const attachmentSize = 32;
const primaryActionSize = 34;

const useStyles = createStyles(({ css }) => {
    return css({
        '&.input-box': {
            display: 'flex',
            flexDirection: 'column',
            gap: spacing.xxs,
            width: '100%',
            // 文件分栏会压缩输入区，按实际可用宽度收起次要标签，保留发送入口。
            containerType: 'inline-size',
            maxWidth: 'calc(var(--chat-column-width) + 2 * var(--chat-gutter))',
            marginInline: 'auto',
            padding: `${spacing.sm}px var(--chat-gutter) ${spacing.sm}px`,

            '& .agent-progress': {
                border: `1px solid ${colors.hairline}`,
                borderRadius: 14,
                color: colors.body,
                fontSize: 12,
                background: colors['surface-elevated'],
                overflow: 'hidden',
                '& button, & summary': {
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 12px',
                    cursor: 'pointer',
                    minWidth: 0,
                    '&:hover': { background: colors['surface-soft'] }
                },
                '& button': {
                    width: '100%',
                    border: 0,
                    color: colors.ink,
                    background: 'transparent',
                    font: 'inherit',
                    fontWeight: 600,
                    '& span': { marginRight: 'auto', color: colors.body, fontWeight: 400 }
                },
                '& .agent-rows': {
                    maxHeight: 'min(24vh, 200px)',
                    overflowY: 'auto',
                    borderTop: `1px solid ${colors.hairline}`
                },
                '& summary': {
                    fontVariantNumeric: 'tabular-nums',
                    color: colors.muted,
                    '& strong, & .agent-task': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                    '& strong': { maxWidth: '32%', color: colors.ink },
                    '& .agent-task': { flex: 1 },
                    '& span:last-child': { minWidth: 34, textAlign: 'right' }
                },
                '& .agent-state[data-state=running]': { color: colors.primary },
                '& .agent-state[data-state=completed]': { color: colors.success },
                '& .agent-state[data-state=failed]': { color: colors.error },
                '& .agent-detail': {
                    padding: '4px 12px 10px',
                    whiteSpace: 'pre-wrap',
                    overflowWrap: 'anywhere',
                    lineHeight: 1.6,
                    '& div': { color: colors.muted }
                }
            },
            '& .input-box-composer': {
                background: colors['surface-elevated'],
                border: `1px solid ${colors.hairline}`,
                borderRadius: 18,
                boxShadow: shadows.subtle,
                transition:
                    'border-color var(--motion-fast) var(--motion-ease), box-shadow var(--motion-fast) var(--motion-ease)',
                '&:focus-within': {
                    borderColor: `color-mix(in srgb, ${colors.primary} 34%, ${colors.hairline})`,
                    boxShadow: `0 0 0 3px color-mix(in srgb, ${colors.primary} 6%, transparent), ${shadows.subtle}`
                }
            },

            '& .input-box-composer .input-box-editor': {
                padding: '12px 16px 10px',
                '& textarea': {
                    fontSize: 15,
                    caretColor: colors.primary,
                    '&::placeholder': { color: colors.muted }
                }
            },

            '& .input-box-composer .input-box-footer': {
                padding: '0 10px 10px'
            },

            '& .input-box-toolbar': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,

                '& .input-box-toolbar-leading': {
                    minWidth: 0,
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: spacing.xxs,
                    '& button': {
                        borderRadius: 16,
                        fontSize: 13,
                        fontWeight: 500,
                        gap: 6
                    }
                },

                '& .input-box-attach-button': {
                    width: attachmentSize,
                    minWidth: attachmentSize,
                    height: attachmentSize,
                    padding: 0,
                    background: colors['surface-soft'],
                    '& .lucide': { fontSize: 17 },
                    '&:enabled:hover': { background: colors.hairline }
                },

                '& .input-box-primary-actions': {
                    display: 'flex',
                    alignItems: 'center',
                    gap: 5,
                    minWidth: 0,
                    marginInlineStart: 'auto',
                    '& > button:last-child': {
                        width: primaryActionSize,
                        minWidth: primaryActionSize,
                        height: primaryActionSize,
                        borderRadius: '50%',
                        '& .lucide-arrow-up': { fontSize: 18 },
                        border: 0,
                        boxShadow: 'none',
                        background: colors.ink,
                        color: colors.canvas,
                        '&:enabled:hover': { background: colors.body, color: colors.canvas },
                        '&:disabled': { background: colors['surface-soft'], color: colors.muted }
                    }
                }
            },

            '& .input-box-model': {
                minWidth: 0,
                maxWidth: 'min(49cqi, 302px)',
                height: 32,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '0 8px',
                border: 0,
                borderRadius: 10,
                color: colors.body,
                background: 'transparent',
                fontSize: 13,
                fontWeight: 500,
                cursor: 'pointer',
                '&:enabled:hover, &[aria-expanded=true]': { background: colors['surface-soft'] },
                '&:disabled': { opacity: 0.6, cursor: 'default' },
                '& .model-name': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                '& .effort-label, & svg': { whiteSpace: 'nowrap', color: colors.muted, flexShrink: 0 }
            },
            '@container (max-width: 490px)': {
                '& .input-box-toolbar-leading button:not(.zhuixun-btn-dangerous) .approval-label, & .input-box-toolbar-leading .lucide-chevron-down':
                    { display: 'none' },
                '& .input-box-composer .input-box-editor textarea::placeholder': { fontSize: 13 }
            },
            '@container (max-width: 385px)': {
                '& .input-box-model .effort-label': { display: 'none' },
                '& .input-box-toolbar-leading .zhuixun-btn-dangerous .approval-label': { display: 'inline' },
                '& .input-box-primary-actions': { gap: 2 }
            },

            '&.is-dragover': {
                outline: `2px dashed ${colors.primary}`,
                outlineOffset: -4
            },

            '& .input-box-attachments': {
                display: 'flex',
                flexWrap: 'wrap',
                maxHeight: 'min(24vh, 160px)',
                overflowY: 'auto',
                gap: spacing.xs
            },

            '& .input-box-attachment': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                maxWidth: 'min(100%, 268px)',
                padding: `${spacing.xxs}px ${spacing.xs}px`,
                border: `1px solid ${colors.hairline}`,
                borderRadius: rounded.md,
                background: colors['surface-soft'],
                fontSize: typography.caption.fontSize,
                color: colors.body,

                '&.is-error': {
                    maxWidth: 'min(100%, 320px)',
                    borderColor: colors.error,
                    color: colors.error
                },

                '& .input-box-upload-error, & button': {
                    flexShrink: 0,
                    whiteSpace: 'nowrap'
                },

                '& .input-box-file-size': {
                    color: colors.muted,
                    flexShrink: 0,
                    fontSize: 11,
                    fontVariantNumeric: 'tabular-nums'
                },
                '& .zhuixun-image': { flexShrink: 0, cursor: 'zoom-in' },
                '& .input-box-attachment-icon': {
                    color: colors.muted
                },

                '& .input-box-attachment-thumb': {
                    width: 28,
                    height: 28,
                    objectFit: 'cover',
                    borderRadius: rounded.xs
                },

                '& .input-box-attachment-name': {
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                },

                '& .input-box-attachment-remove': {
                    marginLeft: 'auto',
                    color: colors['muted-soft'],
                    cursor: 'pointer',
                    '&:hover': {
                        color: colors.body
                    }
                }
            }
        }
    });
});

export default useStyles;
