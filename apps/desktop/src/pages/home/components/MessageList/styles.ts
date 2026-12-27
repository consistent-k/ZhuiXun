import { colors, rounded, spacing } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.message-list': {
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            '& .message-item--assistant:has(.message-item-actions) + .message-item--user': { marginTop: -10 },
            '& .message-item--user + .message-item--user': { marginTop: 10 },
            '& .turn-artifacts': {
                display: 'flex',
                flexDirection: 'column',
                marginTop: 12,
                gap: spacing.xs,
                '& .workspace-file-reference': {
                    display: 'inline-flex',
                    gap: spacing.sm,
                    alignItems: 'center',
                    maxWidth: '100%',
                    fontSize: 14,
                    '& > svg': { color: colors.primary, fontSize: 18 },
                    '& button': { flexShrink: 0 },
                    padding: '6px 8px 6px 12px',
                    border: '1px solid ' + colors.hairline,
                    borderRadius: rounded.lg,
                    background: colors['surface-soft']
                },
                '& .workspace-file-reference > span:nth-child(2)': {
                    flex: 1,
                    minWidth: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                }
            }
        },

        '&.message-list-placeholder': {
            paddingBlock: spacing.lg,
            textAlign: 'center',
            containerType: 'inline-size',
            '& .welcome-compass': {
                width: 48,
                display: 'block',
                margin: '0 auto 16px',
                color: colors.ink
            },
            '& h1': {
                margin: 0,
                fontSize: 'clamp(23px, 5cqi, 30px)',
                fontWeight: 600,
                lineHeight: 1.35,
                letterSpacing: '-0.02em',
                color: colors.ink
            },
            '& .chat-starters': {
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                maxWidth: 576,
                margin: '28px auto 0',
                gap: spacing.sm,
                '& button': {
                    height: 72,
                    paddingInline: 14,
                    justifyContent: 'flex-start',
                    gap: 10,
                    borderRadius: rounded.xl,
                    background: colors['surface-elevated'],
                    boxShadow: 'none',
                    color: colors.ink,
                    borderColor: colors.hairline,
                    '&:enabled:is(:hover, :focus-visible)': {
                        color: colors.ink,
                        borderColor: colors['surface-cream-strong'],
                        background: colors['surface-soft'],
                        '& .starter-icon': { background: colors.ink, color: colors.canvas }
                    }
                },
                '& .starter-icon': {
                    transition:
                        'background-color var(--motion-fast) var(--motion-ease), color var(--motion-fast) var(--motion-ease)',
                    display: 'grid',
                    placeItems: 'center',
                    width: 32,
                    height: 32,
                    borderRadius: '50%',
                    background: colors['surface-soft'],
                    fontSize: 16
                },
                '& .starter-copy': {
                    display: 'grid',
                    gap: 3,
                    textAlign: 'left',
                    fontSize: 14,
                    fontWeight: 500,
                    lineHeight: 1.45,
                    '& span': { color: colors.muted, fontSize: 12, fontWeight: 400 }
                }
            },
            '@container (max-width: 559px)': {
                '& .chat-starters': {
                    gridTemplateColumns: 'minmax(0, 1fr)',
                    maxWidth: 330,
                    gap: spacing.xs,
                    marginTop: 20,
                    '& button': { height: 52 },
                    '& .starter-copy': {
                        display: 'flex',
                        flex: 1,
                        alignItems: 'center',
                        justifyContent: 'space-between'
                    }
                }
            },
            '@container (max-width: 264px)': {
                '& .chat-starters .starter-copy span': { display: 'none' }
            }
        }
    });
});

export default useStyles;
