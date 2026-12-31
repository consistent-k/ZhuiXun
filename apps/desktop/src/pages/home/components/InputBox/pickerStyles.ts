import { colors } from '@/theme/tokens';
import createStyles from '@/utils/createStyles';

export const usePickerStyles = createStyles(({ css }) =>
    css({
        width: 'min(322px, calc(100vw - 48px))',
        fontSize: 13,
        maxHeight: 'calc(100vh - 92px)',
        overflowY: 'auto',
        color: colors.body,
        '& .model-search': {
            color: colors.muted,
            padding: '6px 10px 10px',
            gap: 5,
            borderRadius: 0,
            borderBottom: '1px solid ' + colors.hairline,
            // Ant Design 的无边框输入框会在外层绘制焦点轮廓，改用已有的分隔线提示焦点。
            '&:focus-within': { outline: 'none', borderBottomColor: colors.muted },
            '& input': { fontSize: 14, color: colors.ink }
        },
        '& .model-list': {
            maxHeight: 'clamp(106px, calc(100vh - 308px), 344px)',
            overflowY: 'auto',
            paddingBlock: 6,
            overscrollBehavior: 'contain',
            scrollbarWidth: 'thin'
        },
        '& .provider-name': {
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 10px 5px',
            fontSize: 12,
            fontWeight: 600,
            color: colors.muted,
            letterSpacing: '.04em',
            '& span': { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' },
            '&::after': { content: '""', flex: '1 0 16px', height: 1, background: colors.hairline }
        },
        '& .model-list button, & .model-manage': {
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '0 10px',
            height: 36,
            width: '100%',
            border: 0,
            borderRadius: 9,
            background: 'transparent',
            cursor: 'pointer',
            textAlign: 'left',
            color: colors.ink,
            fontSize: 14,
            fontWeight: 450,
            '& svg': { width: 17, height: 17, flexShrink: 0 },
            '&[aria-pressed=true]': { background: colors['surface-soft'], fontWeight: 550 },
            '&:enabled:focus-visible': {
                background: colors['surface-soft'],
                outline: '1px solid ' + colors.muted,
                outlineOffset: -1
            },
            '&:enabled:hover': { background: colors['surface-soft'] },
            '&:disabled': { opacity: 0.5, cursor: 'not-allowed' }
        },
        '& .model-title': {
            flex: 1,
            minWidth: 0,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            '& small': { marginInlineStart: 10, color: colors.muted, fontSize: 12, fontWeight: 400 }
        },
        '& .model-empty': { textAlign: 'center', color: colors.muted, padding: 20 },
        '& .model-effort': {
            padding: '11px 8px 12px',
            borderBlock: '1px solid ' + colors.hairline,
            '& .effort-title': { fontWeight: 500, fontSize: 13, marginBottom: 8, color: colors.body },
            '& .zhuixun-segmented': { padding: 3, background: colors['surface-soft'], borderRadius: 10 },
            '& .zhuixun-segmented-item-label': { fontSize: 13, paddingInline: 0, lineHeight: '28px', minHeight: 28 },
            '& .zhuixun-segmented-item-selected': {
                fontWeight: 550,
                color: colors.ink,
                background: colors['surface-elevated'],
                boxShadow: '0 1px 4px #0001, 0 0 0 1px #00000008',
                borderRadius: 7
            }
        },
        '& button.model-manage': { marginTop: 5, fontSize: 13, color: colors.body }
    })
);
