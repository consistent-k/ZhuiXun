import { spacing } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.skill-form': {
            '&[hidden]': { display: 'none' },

            '& .skill-form-trigger-row': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                marginBottom: spacing.xs
            },

            '& .skill-form-trigger-input': {
                minWidth: 0,
                flex: 1
            }
        }
    });
});

export default useStyles;
