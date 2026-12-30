import { WINDOW_CONTROLS_RESERVE } from '@/components/PageHeader';
import createStyles from '@/utils/createStyles';

export default createStyles(({ css, token, prefixCls }) =>
    css({
        '&.chat-workspace': {
            position: 'relative',
            display: 'flex',
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden',
            '&.chat-workspace-preview-open': {
                overflowX: 'auto',
                '& > .chat-workspace-chat': { minWidth: 320 }
            },
            '& .chat-workspace-chat': { display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0, minHeight: 0 },
            // 阈值降低后显式留出卡片空间，避免摘要覆盖消息与输入框。
            '&.chat-workspace-summary-visible .chat-area-workspace': { marginRight: 348 },
            '&.chat-workspace-summary-visible:has(.approval-dock--question) .chat-area-workspace': { marginRight: 0 },
            '& .workspace-summary-float': {
                position: 'absolute',
                top: 76,
                right: 20,
                width: 320,
                maxHeight: 'calc(100% - 100px)',
                display: 'flex',
                overflow: 'hidden',
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: 20,
                background: token.colorBgContainer,
                boxShadow: token.boxShadowSecondary
            },
            // 宽屏提问面板会占据右侧留白，此时不叠加摘要卡片。
            '&:has(.approval-dock--question) .workspace-summary-float': { display: 'none' },
            '& .workspace-panel': {
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                flexShrink: 0,
                minHeight: 0,
                background: token.colorBgContainer
            },
            '&.chat-workspace-compact': {
                '&.chat-workspace-preview-open': { overflow: 'hidden', '& > .chat-workspace-chat': { minWidth: 0 } },
                '& .workspace-panel': { position: 'absolute', inset: 0, width: '100% !important', zIndex: 5 },
                '& .workspace-divider': { display: 'none' }
            },
            '& .workspace-divider': {
                // 首次移动就跨进 iframe 时，浏览器可能尚未完成指针捕获。
                '&:active + .workspace-panel iframe': { pointerEvents: 'none' },
                touchAction: 'none',
                width: 5,
                cursor: 'col-resize',
                flexShrink: 0,
                background: `linear-gradient(to right, transparent 2px, ${token.colorBorderSecondary} 2px 3px, transparent 3px)`,
                '&:hover, &:focus-visible': { background: token.colorPrimary }
            },
            '&.chat-workspace-expanded': {
                '& .workspace-panel': { position: 'fixed', inset: 0, width: '100% !important', zIndex: 900 },
                '& .workspace-divider': { display: 'none' },
                // 全屏会盖住侧栏原有的窗口拖动区，正文必须继续接收选区和点击。
                '& .workspace-active-content': { WebkitAppRegion: 'no-drag' }
            },
            '&.chat-workspace-preview-open .chat-area-header.platform-win': { paddingRight: 12 },
            '&.chat-workspace-compact .workspace-preview-header.platform-mac-compact, &.chat-workspace-expanded .workspace-preview-header.platform-mac':
                { paddingLeft: 80 },
            '& .workspace-preview-header': {
                // Electron 先于 DOM 接管拖动。仅标签和按钮排除，标签上下的留白在多文件时仍能拖动窗口。
                WebkitAppRegion: 'drag',
                userSelect: 'none',
                display: 'flex',
                alignItems: 'center',
                boxSizing: 'border-box',
                height: 48,
                flexShrink: 0,
                padding: '0 8px',
                gap: 4,
                borderBottom: '1px solid var(--color-hairline-soft)',
                '&.platform-win': { paddingRight: WINDOW_CONTROLS_RESERVE, paddingLeft: 4, gap: 2 },
                '& button, & .workspace-tab': { WebkitAppRegion: 'no-drag' },
                '& > button': {
                    width: 28,
                    minWidth: 28,
                    height: 28,
                    borderRadius: 7,
                    color: token.colorTextSecondary,
                    padding: 0
                },
                '& svg': { width: 16, height: 16, strokeWidth: 1.75, flexShrink: 0 },
                '& .workspace-tabs': {
                    display: 'flex',
                    alignItems: 'center',
                    position: 'relative',
                    gap: 4,
                    flex: 1,
                    minWidth: 0,
                    height: 32,
                    overflowX: 'auto',
                    overflowY: 'hidden',
                    scrollbarWidth: 'none',
                    containerType: 'inline-size',
                    '@container (max-width: 80px)': { '& .workspace-tab-label svg': { display: 'none' } }
                },
                '& .workspace-tab': {
                    boxSizing: 'border-box',
                    position: 'relative',
                    display: 'flex',
                    alignItems: 'center',
                    borderRadius: 8,
                    height: 28,
                    flex: '1 1 156px',
                    minWidth: 'min(60px, 100%)',
                    maxWidth: 156,
                    color: token.colorTextSecondary,
                    '&:hover': { background: token.colorFillQuaternary, color: token.colorText },
                    '&[data-active=true]': {
                        // 标签拥挤时优先保留活动文件名，其他标签仍可收缩与横向滚动。
                        minWidth: 'min(132px, 100%)',
                        background: token.colorFillTertiary,
                        color: token.colorText,
                        boxShadow: '0 1px 2px rgb(0 0 0 / 6%)'
                    },
                    '& button': {
                        background: 'transparent',
                        color: 'inherit',
                        font: 'inherit',
                        border: 0,
                        display: 'flex',
                        alignItems: 'center',
                        cursor: 'pointer',
                        outlineOffset: -2
                    },
                    '&:is([data-active=true],:hover,:focus-within) .workspace-tab-close': {
                        opacity: 1,
                        pointerEvents: 'auto'
                    },
                    '&:is([data-active=true],:hover,:focus-within) .workspace-tab-label': { paddingRight: 24 },
                    '&[data-active=true] .workspace-tab-label svg': { color: token.colorPrimary },
                    '& .workspace-tab-label': {
                        padding: '0 8px',
                        gap: 5,
                        fontSize: 12,
                        height: '100%',
                        width: '100%',
                        minWidth: 0,
                        borderRadius: 8,
                        '& svg': { width: 14, height: 14 },
                        '& span': { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }
                    },
                    '& .workspace-tab-close': {
                        position: 'absolute',
                        right: 4,
                        width: 18,
                        height: 18,
                        padding: 0,
                        borderRadius: 5,
                        justifyContent: 'center',
                        opacity: 0,
                        pointerEvents: 'none',
                        color: token.colorTextSecondary,
                        '&:hover': { background: token.colorFillSecondary, color: token.colorText },
                        '& svg': { width: 13, height: 13 }
                    }
                }
            },
            '& .workspace-active-content': { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 },
            '& .workspace-summary': {
                overflow: 'auto',
                padding: 20,
                flex: 1,
                '& section': {
                    paddingTop: 20,
                    paddingBottom: 16,
                    borderBottom: `1px solid ${token.colorBorderSecondary}`
                },
                '& h3': { fontSize: 13, fontWeight: 600, margin: '0 0 12px' },
                '& small': { color: token.colorTextSecondary, marginLeft: 8, fontWeight: 400 },
                '& ul': { padding: 0, listStyle: 'none', margin: 0 },
                '& li': { marginBottom: 10, fontSize: 13, overflowWrap: 'anywhere' }
            },
            '& .workspace-summary-top': {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                color: token.colorTextSecondary,
                fontSize: 12
            },
            '& .workspace-task-completed': { color: token.colorTextSecondary },
            '& .workspace-task-in_progress': { color: token.colorPrimary },
            '& .workspace-muted, & .workspace-empty': { color: token.colorTextSecondary, fontSize: 13 },
            '& .workspace-empty': { padding: 24 },
            '& .workspace-file-preview': {
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                minWidth: 0,
                flex: 1,
                containerType: 'inline-size'
            },
            '& .workspace-file-tools': {
                display: 'flex',
                alignItems: 'center',
                gap: 2,
                padding: '6px 10px',
                borderBottom: '1px solid ' + token.colorBorderSecondary,
                '& .workspace-real-type': {
                    flexShrink: 0,
                    color: token.colorPrimary,
                    background: token.colorPrimaryBg,
                    fontSize: 11,
                    padding: '2px 5px',
                    borderRadius: 4
                },
                '& .workspace-info': {
                    flex: 1,
                    minWidth: 0,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    fontSize: 12
                },
                '& .workspace-file-size': { marginLeft: 8 },
                '& button': { width: 28, minWidth: 28, height: 28, color: token.colorTextSecondary, borderRadius: 6 },
                '& button svg': { width: 16, height: 16, strokeWidth: 1.75 },
                '& button[aria-pressed=true]': { background: token.colorPrimaryBg, color: token.colorPrimary },
                [`& .${prefixCls}-segmented-item-label`]: { fontSize: 12, paddingInline: 9, lineHeight: '23px' },
                '@container (max-width: 385px)': {
                    paddingInline: 5,
                    gap: 0,
                    '& button': { width: 25, minWidth: 25 },
                    '& .workspace-file-size': { display: 'none' },
                    [`& .${prefixCls}-segmented-item-label`]: { paddingInline: 6 }
                }
            },
            [`& .${prefixCls}-tree-switcher_open svg`]: { transform: 'rotate(90deg)' },
            [`& .${prefixCls}-tree-node-content-wrapper`]: { minWidth: 0, overflowWrap: 'anywhere' },
            '& .workspace-tree-label': {
                fontFamily: token.fontFamilyCode,
                fontSize: 12,
                color: token.colorTextSecondary,
                '& small': {
                    marginLeft: 10,
                    fontSize: 12,
                    color: `color-mix(in srgb, ${token.colorSuccessText} 68%, ${token.colorText})`,
                    display: 'inline-block',
                    verticalAlign: 'bottom',
                    maxWidth: '38cqi',
                    whiteSpace: 'nowrap',
                    textOverflow: 'ellipsis',
                    overflow: 'hidden'
                }
            },
            '& .workspace-file-preview.is-expanded': {
                position: 'fixed',
                inset: 0,
                zIndex: 900,
                background: token.colorBgContainer
            },
            '& .workspace-source-controls': {
                position: 'sticky',
                top: 0,
                left: 0,
                zIndex: 1,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexWrap: 'wrap',
                padding: '6px 10px',
                background: token.colorBgContainer,
                ['& > .' + prefixCls + '-input-affix-wrapper']: { flex: 1, minWidth: 110 },
                '& small': { whiteSpace: 'nowrap' }
            },
            '& .workspace-document': {
                lineHeight: 1.75,
                '& table': { borderCollapse: 'collapse' },
                '& th': { background: token.colorFillQuaternary },
                '& td, & th': {
                    padding: '4px 10px',
                    minWidth: 64,
                    maxWidth: 360,
                    border: '1px solid ' + token.colorBorderSecondary,
                    whiteSpace: 'pre-wrap'
                },
                '& pre': { whiteSpace: 'pre-wrap' }
            },
            '& .workspace-file-size': { color: token.colorTextSecondary, fontVariantNumeric: 'tabular-nums' },
            '& .workspace-preview-actions': {
                display: 'flex',
                gap: 6,
                flexWrap: 'wrap',
                alignItems: 'center',
                padding: '8px 10px',
                borderBottom: `1px solid ${token.colorBorderSecondary}`,
                '& > span:first-child': {
                    flex: '1 1 80px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontSize: 12
                }
            },
            '& .workspace-preview-content': {
                flex: 1,
                minHeight: 0,
                overflow: 'auto',
                padding: 12,
                overflowWrap: 'anywhere',
                '&:has(> .workspace-web)': { padding: 0, overflow: 'hidden' },
                '& > .workspace-web': {
                    display: 'block',
                    width: '100%',
                    height: '100%',
                    border: 0,
                    background: '#fff'
                },
                '& > .workspace-svg': { display: 'block', width: '100%', height: '100%', objectFit: 'contain' },
                '&:has(> .workspace-code)': { padding: 0 },
                '& > .workspace-source-controls': {
                    borderBottom: '1px solid ' + token.colorBorderSecondary,
                    color: token.colorTextSecondary
                }
            },
            '& .workspace-code': {
                '& :is(.syntax-tag,.syntax-keyword,.syntax-doctype,.syntax-doctype-tag,.syntax-atrule,.syntax-important)':
                    {
                        color: 'light-dark(#a02069, #ff8cba)'
                    },
                '& :is(.syntax-property,.syntax-attr-name,.syntax-selector,.syntax-variable,.syntax-key,.syntax-parameter,.syntax-table-header)':
                    { color: 'light-dark(#154fc0, #91caff)' },
                '& :is(.syntax-string,.syntax-attr-value,.syntax-template-string,.syntax-regex,.syntax-char,.syntax-url,.syntax-value,.syntax-blockquote)':
                    { color: 'light-dark(#086342, #90d8a7)' },
                '& :is(.syntax-number,.syntax-boolean,.syntax-constant,.syntax-unit,.syntax-hexcode)': {
                    color: 'light-dark(#a44407, #ffb575)'
                },
                '& :is(.syntax-function,.syntax-class-name,.syntax-builtin,.syntax-title,.syntax-method)': {
                    color: 'light-dark(#6e3bb1, #c9a5ff)'
                },
                '& :is(.syntax-comment,.syntax-prolog,.syntax-cdata)': {
                    color: 'light-dark(#637184, #9aa7bf)',
                    fontStyle: 'italic'
                },
                '& .syntax-value:nth-child(even)': { color: 'light-dark(#154fc0, #91caff)' },
                '& :is(.syntax-operator,.syntax-entity,.syntax-symbol)': { color: 'light-dark(#046d81, #73dbea)' },
                fontSize: 13,
                lineHeight: '22px',
                paddingBlock: 12,
                tabSize: 4,
                '&.wrap': {
                    width: '100%',
                    whiteSpace: 'pre-wrap',
                    '& > div > span:last-child': { minWidth: 0, overflowWrap: 'anywhere', paddingRight: 12 }
                },
                '& > div:hover': { backgroundColor: token.colorFillQuaternary },
                margin: 0,
                whiteSpace: 'pre',
                width: 'max-content',
                minWidth: '100%',
                '& > div': { display: 'flex' },
                fontFamily: token.fontFamilyCode
            },
            '& .workspace-line-number': {
                display: 'inline-block',
                flex: '0 0 auto',
                minWidth: '4ch',
                marginRight: 14,
                paddingLeft: 6,
                borderRight: '1px solid ' + token.colorBorderSecondary,
                fontSize: 11,
                boxSizing: 'content-box',
                color: token.colorTextSecondary,
                userSelect: 'none',
                textAlign: 'right',
                paddingRight: 10
            },
            '& .workspace-code-selected': {
                background: token.colorPrimaryBg,
                boxShadow: `inset 3px 0 ${token.colorPrimary}`
            },
            '& .workspace-pdf, & .workspace-image': {
                display: 'flex',
                flexDirection: 'column',
                minHeight: 0,
                flex: 1,
                '& .workspace-preview-actions': {
                    justifyContent: 'center',
                    flexWrap: 'wrap',
                    padding: '8px 4px',
                    fontSize: 12
                },
                '& .workspace-preview-content': { scrollbarGutter: 'stable' }
            },
            '& .workspace-pdf-controls': {
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums'
            },
            '& .workspace-thumbnails': {
                display: 'flex',
                gap: 8,
                justifyContent: 'center',
                padding: 6,
                overflow: 'auto',
                '& button': {
                    border: '1px solid ' + token.colorBorder,
                    background: token.colorFillQuaternary,
                    color: token.colorText,
                    cursor: 'pointer',
                    borderRadius: 6,
                    fontSize: 12
                },
                '& button[aria-current]': { borderColor: token.colorPrimary, color: token.colorPrimary },
                '& canvas': { display: 'block', maxWidth: 56, maxHeight: 56, margin: '4px auto' }
            },
            '& .workspace-pdf .workspace-preview-content canvas': {
                display: 'block',
                margin: '12px auto',
                maxWidth: 'none',
                boxShadow: `0 0 0 1px ${token.colorBorderSecondary}`
            },
            '& .workspace-image img, & .workspace-pdf .workspace-preview-content canvas': {
                cursor: 'grab',
                touchAction: 'none',
                '&:active': { cursor: 'grabbing' }
            },
            '& .workspace-image img': { display: 'block', objectFit: 'contain' }
        }
    })
);
