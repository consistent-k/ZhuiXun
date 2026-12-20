import { colors, spacing, typography } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.home-page': {
            flex: 1,
            display: 'flex',
            minWidth: 0,

            '&.home-page-pending': { flexDirection: 'column' },
            '& .home-page-list-status': {
                display: 'flex',
                flex: 1,
                flexDirection: 'column',
                justifyContent: 'center',
                alignItems: 'center',
                gap: spacing.md,
                padding: spacing.md,
                textAlign: 'center',
                color: colors.muted,
                fontSize: typography['body-sm'].fontSize
            }
        }
    });
});

export default useStyles;
