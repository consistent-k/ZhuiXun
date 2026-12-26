import { colors, listPageInset, rounded, spacing } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

const useStyles = createStyles(({ css }) => {
    return css({
        '&.automation-editor': {
            '& .zhuixun-modal-title': { fontSize: 17 },
            '& .zhuixun-form-item-label > label': { fontSize: 13, color: colors.body },
            '& textarea': { lineHeight: 1.65 },
            '& .zhuixun-typography-secondary': { fontSize: 12, color: colors.muted }
        },
        // 抽屉挂到 body 后不再继承任务页祖先选择器，显式共享列表和详情样式。
        '&.automation-drawer': {
            '& .execution-detail': {
                color: colors.body,
                fontSize: 13,
                lineHeight: 1.7,
                overflowWrap: 'anywhere',
                '& section': { paddingBlock: 16, borderBottom: '1px solid ' + colors.hairline },
                '& section:first-child': { paddingTop: 0 },
                '& h3,& h4': { color: colors.ink, margin: '0 0 8px', fontWeight: 600 },
                '& p': { whiteSpace: 'pre-wrap', margin: '6px 0' },
                '& small': { fontSize: 12, color: colors.muted },
                '& .zhuixun-space,& textarea': { marginBlock: 10 }
            },
            '& .zhuixun-drawer-title': { fontSize: 15, overflowWrap: 'anywhere' },

            '& .automation-history': {
                padding: 0,
                margin: 0,
                listStyle: 'none',
                minHeight: 60,
                overflowWrap: 'anywhere',
                fontVariantNumeric: 'tabular-nums',
                '& li': { paddingBlock: 14, borderBottom: `1px solid ${colors.hairline}` },
                '& .automation-title': { justifyContent: 'space-between' },
                '& .automation-title > span:first-child': { fontSize: 13, color: colors.ink, fontWeight: 500 },
                '& .automation-history-meta': { fontSize: 12, color: colors.muted, marginTop: 6 }
            },
            '& .zhuixun-drawer-body .zhuixun-pagination': { marginTop: 16, justifyContent: 'center' }
        },
        '&.automations-page, &.automation-drawer': {
            '& .automation-title': {
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                '& h3': { margin: 0, fontSize: 15, lineHeight: 1.5, fontWeight: 600, color: colors.ink },
                '& > span:not(.zhuixun-tag)': { fontSize: 12, color: colors.muted },
                '& .is-enabled::before': {
                    display: 'inline-block',
                    content: '""',
                    width: 6,
                    height: 6,
                    borderRadius: '50%',
                    background: colors.success,
                    marginRight: 5,
                    verticalAlign: '2px'
                }
            },
            '& .automation-last-error': { marginTop: 6, fontSize: 12, color: colors.error }
        },
        '&.automations-page': {
            '& .automations-toolbar .zhuixun-segmented': {
                maxWidth: '100%',
                overflowX: 'auto',
                scrollbarWidth: 'thin'
            },
            '& .execution-tools': {
                display: 'flex',
                alignItems: 'center',
                gap: spacing.xs,
                width: 'min(100%,320px)',
                '& .zhuixun-input-affix-wrapper': { minWidth: 0, flex: 1 },
                '& .zhuixun-btn': { flexShrink: 0 }
            },
            '& .execution-row': {
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                width: '100%',
                background: 'transparent',
                textAlign: 'left',
                border: 0,
                borderBottom: '1px solid ' + colors.hairline,
                padding: '18px 12px',
                cursor: 'pointer',
                color: colors.muted,
                transition: 'background-color 150ms ease',
                '&:hover,&:focus-visible': { background: colors['surface-soft'], borderRadius: rounded.lg },
                '& > div': { minWidth: 0, flex: 1 },
                '& .zhuixun-typography': {
                    fontSize: 14,
                    color: colors.ink,
                    fontWeight: 500,
                    maxWidth: '100%',
                    display: 'block',
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                    textOverflow: 'ellipsis'
                },
                '& small': {
                    display: 'block',
                    fontSize: 12,
                    marginTop: 6,
                    color: colors.muted,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis'
                },
                '& > .anticon': { fontSize: 11 }
            },
            flex: 1,
            minWidth: 0,
            height: '100dvh',
            display: 'flex',
            flexDirection: 'column',
            background: colors.canvas,
            overflow: 'hidden',

            '& .automations-scroll': {
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                padding: `var(--page-block-inset) ${listPageInset('100cqi')}`,
                containerType: 'inline-size',
                scrollbarWidth: 'thin',
                scrollbarColor: `${colors['surface-cream-strong']} transparent`
            },
            '& .automations-toolbar': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: spacing.sm,
                flexWrap: 'wrap',
                marginBottom: spacing.md
            },
            '& .automation-list': { margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: spacing.sm },
            '& .automation-row': {
                display: 'grid',
                gridTemplateColumns: 'minmax(0,1fr) minmax(192px, 25%) auto',
                alignItems: 'center',
                gap: 20,
                padding: '18px 16px 18px 20px',
                border: `1px solid ${colors.hairline}`,
                borderRadius: rounded.xl,
                overflowWrap: 'anywhere',
                '&:hover, &:focus-within': { borderColor: colors['surface-cream-strong'] }
            },
            '& .automation-prompt': {
                marginTop: 5,
                color: colors.muted,
                fontSize: 13,
                lineHeight: 1.6,
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden'
            },
            '& .automation-schedule': {
                fontSize: 13,
                lineHeight: 1.6,
                color: colors.body,
                fontVariantNumeric: 'tabular-nums',
                '& .anticon': { marginRight: 3, color: colors.muted },
                '& span:not(.anticon)': { display: 'block', marginTop: 4, fontSize: 12, color: colors.muted }
            },
            '& .automation-actions': {
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                '& .zhuixun-btn': { width: 32, height: 32, fontSize: 16, borderRadius: 10 },
                '& .zhuixun-btn:not(:hover):not(:focus-visible)': { color: colors.muted },
                '& .zhuixun-switch': { marginRight: 10 }
            },
            '@container (max-width: 700px)': {
                '& .execution-tools': { width: '100%' },
                '& .automation-row': { gridTemplateColumns: 'minmax(0,1fr) auto', padding: 16, gap: 12 },
                '& .automation-info': { gridColumn: '1 / -1' }
            },
            '@container (max-width: 480px)': {
                '& .automation-row': { gridTemplateColumns: 'minmax(0,1fr)' },
                '& .automation-actions': { paddingTop: 8, borderTop: `1px solid ${colors['hairline-soft']}` },
                '& .automation-actions .zhuixun-switch': { marginRight: 'auto' },
                '& .automations-toolbar .zhuixun-segmented-item-label': { paddingInline: 8 },
                '& .automations-toolbar .zhuixun-btn': { paddingInline: 10 }
            }
        }
    });
});
export default useStyles;
