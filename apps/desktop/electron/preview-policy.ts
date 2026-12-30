// Electron 45 的 connect-src 不覆盖 ICE，且不识别 CSP webrtc。由网络进程限制预览文档的连接。
export const previewHeaders = {
    'Connection-Allowlist': '()',
    'X-DNS-Prefetch-Control': 'off',
    'Referrer-Policy': 'no-referrer'
};

// iframe 的 autoplay 权限本身无法覆盖 Electron 允许无手势播放的默认值。
export const autoplayPolicy = 'document-user-activation-required';
