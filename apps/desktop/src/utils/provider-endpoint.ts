import type { ProviderKind } from '@/services';

export const providerEndpoints: Record<ProviderKind, string> = {
    openai: 'https://api.openai.com/v1',
    anthropic: 'https://api.anthropic.com',
    google: 'https://generativelanguage.googleapis.com/v1beta',
    'openai-compatible': ''
};

export function validEndpoint(input: string) {
    const value = input.trim();
    if (!/^https?:\/\/[^/\s]/i.test(value) || /[\s\\]/.test(value)) return false;
    try {
        const url = new URL(value);
        return !url.username && !url.password && !url.hash && !url.search;
    } catch {
        return false;
    }
}

export const endpointRules = [
    { required: true, whitespace: true, message: '请输入 API 地址' },
    {
        validator: (_: unknown, value?: string) =>
            !value?.trim() || validEndpoint(value)
                ? Promise.resolve()
                : Promise.reject(new Error('请填写完整的 http:// 或 https:// 地址，不含用户名、密码、查询参数或锚点'))
    }
];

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
