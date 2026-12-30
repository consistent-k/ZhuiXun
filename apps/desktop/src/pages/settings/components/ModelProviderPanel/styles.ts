import { colors, rounded } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

export default createStyles(({ css }) =>
    css({
        containerType: 'inline-size',
        '& .model-columns': { display: 'grid', gridTemplateColumns: 'minmax(144px, 23%) minmax(0,1fr)', gap: 20 },
        '& .provider-list': { display: 'flex', flexDirection: 'column', gap: 4 },
        '& .provider-item': {
            justifyContent: 'flex-start',
            gap: 10,
            borderRadius: 10,
            '& .provider-label': { flex: 1, minWidth: 0, textAlign: 'left', fontWeight: 'inherit' },
            '& .model-caption': { fontSize: 12, fontVariantNumeric: 'tabular-nums' },
            width: '100%',
            height: 40,
            paddingInline: 10,
            '&[aria-current=true]': { background: colors['surface-soft'], fontWeight: 600 }
        },
        '& .provider-dropdown': { display: 'none' },
        '& .model-connection': {
            background: colors['surface-soft'],
            padding: 14,
            borderRadius: rounded.lg,
            overflowWrap: 'anywhere'
        },
        '& .model-row': { paddingBlock: 14, borderBottom: '1px solid ' + colors.hairline, overflowWrap: 'anywhere' },
        '& .model-caption': { fontSize: 12, color: colors.muted },
        '@container (max-width: 660px)': {
            '& .model-columns': { gridTemplateColumns: 'minmax(0,1fr)', gap: 12 },
            '& .provider-list': { display: 'none' },
            '& .provider-dropdown': { display: 'flex', width: '100%' }
        }
    })
);
