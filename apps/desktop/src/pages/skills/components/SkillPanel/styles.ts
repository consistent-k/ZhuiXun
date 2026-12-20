import { colors, spacing } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.skill-panel': {
            display: 'flex',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,

            '& .skill-panel-toolbar': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.xs,
                flexWrap: 'wrap',
                padding: 'var(--page-block-inset) var(--extension-inset) 16px'
            },
            '& .skill-panel-title': {
                display: 'flex',
                alignItems: 'baseline',
                gap: spacing.sm,
                flexWrap: 'wrap',
                '& h2': { margin: 0, fontSize: 21, fontWeight: 600, color: colors.ink }
            },
            '& .skill-panel-count': { fontSize: 12, color: colors.muted },
            '& .skill-panel-actions': { display: 'flex', gap: spacing.xs },
            '& .skill-panel-filters': { padding: '0 var(--extension-inset) 16px' },
            '@media (max-width: 560px)': {
                '& .skill-panel-title': { flexDirection: 'column', gap: 2, minHeight: 48 },
                '& .skill-panel-title h2': { fontSize: 18 },
                '& .skill-panel-actions .zhuixun-btn': { paddingInline: 10 },
                '& .skill-panel-toolbar': { paddingBottom: 12 }
            },

            '& .skill-panel-content': {
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                paddingBlock: `${spacing.xxs}px var(--page-block-inset)`
            },

            '& .skill-panel-grid': {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 284px), 1fr))',
                gap: spacing.sm,
                alignItems: 'stretch'
            },

            '& .zhuixun-alert': { marginBottom: spacing.sm }
        }
    });
});

export default useStyles;
