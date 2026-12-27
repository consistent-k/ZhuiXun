import { colors, spacing, rounded } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';
export default createStyles(({ css }) =>
    css({
        '&.agents': {
            paddingBlock: 'var(--page-block-inset)',
            minHeight: 0,
            overflowY: 'auto',
            color: colors.ink,
            '& header,& .agent-head': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.sm,
                flexWrap: 'wrap'
            },
            '& header': { justifyContent: 'space-between', marginBottom: 16 },
            '& h2': { fontSize: 21, fontWeight: 600, margin: 0 },
            '@media (max-width: 560px)': {
                '& header': { minHeight: 48, marginBottom: 12 },
                '& header .zhuixun-btn': { paddingInline: 10 },
                '& h2': { fontSize: 18 }
            },
            '& .agent-grid': {
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,284px),1fr))',
                gap: spacing.sm
            },
            '& .agent-card': {
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                padding: 16,
                border: '1px solid ' + colors.hairline,
                borderRadius: rounded.xl,
                background: colors.canvas,
                minWidth: 0
            },
            '& .agent-name': {
                flex: 1,
                minWidth: 0,
                fontWeight: 600,
                fontSize: 14,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
            },
            '& .agent-icon': {
                background: colors['surface-soft'],
                fontSize: 16,
                width: 32,
                height: 32,
                display: 'grid',
                placeItems: 'center',
                borderRadius: 10
            },
            '& .agent-note': { fontSize: 12, color: colors.muted, overflowWrap: 'anywhere', lineHeight: 1.65 },
            '& .agent-desc': {
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                marginBottom: 'auto',
                fontSize: 13,
                lineHeight: 1.6,
                color: colors.body,
                overflowWrap: 'anywhere'
            },
            '& .agent-foot': { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 },
            '& .agent-model': { flex: 1, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }
        }
    })
);
