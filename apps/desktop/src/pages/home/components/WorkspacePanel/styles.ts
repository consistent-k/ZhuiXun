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
                touchAction: 'none',
                width: 5,
                cursor: 'col-resize',
                flexShrink: 0,
                background: token.colorBorderSecondary,
                '&:hover, &:focus-visible': { background: token.colorPrimary }
            },
            '& .workspace-close': { position: 'absolute', right: 0, top: 2, zIndex: 1 },
            [`& .${prefixCls}-tabs`]: { flex: '0 0 auto', paddingRight: 36 },
            [`& .${prefixCls}-tabs-nav`]: { marginBottom: 0 },
            '& .workspace-tab-label': {
                display: 'block',
                maxWidth: 160,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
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
            '& .workspace-file-preview': { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 },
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
            '& .syntax-keyword': { color: token.colorPrimary },
            '& .syntax-string': { color: token.colorSuccessText },
            '& .syntax-comment': { color: token.colorTextTertiary },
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
                overflowWrap: 'anywhere'
            },
            '& .workspace-code': {
                fontSize: 12,
                lineHeight: '22px',
                margin: 0,
                whiteSpace: 'pre',
                width: 'max-content',
                minWidth: '100%',
                '& > div': { display: 'flex' },
                fontFamily: token.fontFamilyCode
            },
            '& .workspace-line-number': {
                display: 'inline-block',
                flex: '0 0 calc(7ch + 12px)',
                color: token.colorTextSecondary,
                userSelect: 'none',
                textAlign: 'right',
                paddingRight: 12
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
