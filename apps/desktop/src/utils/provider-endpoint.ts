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
        return !url.username && !url.password && !url.hash;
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
                : Promise.reject(new Error('请填写完整的 http:// 或 https:// 地址，不含用户名、密码或锚点'))
    }
];
