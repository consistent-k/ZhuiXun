import { colors, rounded, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.skill-card': {
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            cursor: 'pointer',
            padding: spacing.md,
            background: colors.canvas,
            border: `1px solid ${colors.hairline}`,
            borderRadius: rounded.xl,
            transition:
                'background-color var(--motion-fast) var(--motion-ease), border-color var(--motion-fast) var(--motion-ease), box-shadow var(--motion-fast) var(--motion-ease)',

            '&:hover, &:focus-within': {
                borderColor: colors['surface-cream-strong'],
                background: colors['surface-soft']
            },

            '&.disabled': {
                '& .skill-card-name, & .skill-card-description': { color: colors.muted }
            },

            '& .skill-card-header': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.sm,
                marginBottom: spacing.xs
            },

            '& .skill-card-name': {
                flex: 1,
                minWidth: 0,
                background: 'transparent',
                border: 0,
                cursor: 'pointer',
                textAlign: 'left',
                fontFamily: typography['title-sm'].fontFamily,
                fontSize: 15,
                fontWeight: typography['title-sm'].fontWeight,
                color: colors.ink,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                lineHeight: 1.45
            },

            '& .skill-card-switch': {
                flexShrink: 0
            },

            '& .skill-card-description': {
                display: '-webkit-box',
                WebkitLineClamp: 2,
                // 多行省略依赖此属性与 -webkit-line-clamp 配合，MDN 明确该组合仍受支持。
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                fontFamily: typography['body-sm'].fontFamily,
                fontSize: 13,
                overflowWrap: 'anywhere',
                lineHeight: typography['body-sm'].lineHeight,
                color: colors.muted
            },

            '& .skill-card-footer': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.xs,
                marginTop: 'auto',
                paddingTop: spacing.sm
            },

            '& .skill-card-meta': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                minWidth: 0,
                flexWrap: 'wrap',
                fontSize: typography.caption.fontSize,
                color: colors.muted,
                whiteSpace: 'nowrap'
            },

            '& .skill-card-actions': {
                display: 'flex',
                gap: 2,
                '& button': { width: 28, height: 28, borderRadius: rounded.md, fontSize: 14 },
                '& button:not(:hover):not(:focus-visible)': { color: colors.muted }
            }
        }
    });
});

export default useStyles;
