import { colors, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) =>
    css({
        // antd 会追加布局与状态类，需按独立类名匹配，不能依赖 class 字符串结尾。
        '& .zhuixun-form-item': {
            marginBottom: spacing.md
        },

        '& form > .zhuixun-form-item:last-child': {
            marginBottom: 0
        },

        '& .zhuixun-form-item-label > label': {
            fontSize: typography['body-sm'].fontSize,
            fontWeight: 500
        },

        '& .zhuixun-form-item-extra': {
            minHeight: 0,
            marginTop: spacing.xxs,
            color: colors.muted,
            fontSize: typography.caption.fontSize
        },

        '& .modal-form-grid': {
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
            columnGap: spacing.md
        },

        '& .modal-form-section': {
            paddingTop: spacing.md,
            borderTop: `1px solid ${colors.hairline}`,
            '& > h3': {
                marginBottom: spacing.sm,
                color: colors.ink,
                fontSize: typography['body-sm'].fontSize,
                fontWeight: 600
            },
            '& > .zhuixun-form-item:last-child': {
                marginBottom: 0
            }
        }
    })
);

export default useStyles;
