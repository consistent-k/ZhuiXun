// 仅本机 OpenAI 兼容服务可以省略密钥，远端网关仍要求显式鉴权。
export function localEndpoint(kind: string, baseURL: string) {
    if (kind !== 'openai-compatible') return false;
    try {
        const url = new URL(baseURL);
        return (
            ['http:', 'https:'].includes(url.protocol) &&
            !url.username &&
            !url.password &&
            ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
        );
    } catch {
        return false;
    }
}

export function hasModelAuth(config: { kind: string; baseURL: string; apiKey: string }) {
    return !!config.apiKey || localEndpoint(config.kind, config.baseURL);
}
