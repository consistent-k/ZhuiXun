import type { ProviderKind } from '@zhuixun/shared';
import { z } from 'zod';

import { hasModelAuth } from '@/config/model-auth';
import { headerSecrets, ModelHeaderError, modelHeaders } from '@/config/model-headers';

// 供应商错误可能包含请求头或密钥，只向界面返回固定文案。
export function modelFailure(error: unknown): string {
    // 仅本地校验异常可以安全说明原因；不能因静默丢弃租户或路由头而把请求发到错误的目标。
    if (error instanceof ModelHeaderError) return `请检查模型配置中的自定义请求头：${error.message}`;
    const status = (error as { statusCode?: number } | null)?.statusCode;
    switch (status) {
        case 401:
            return '认证失败，请检查 API Key';
        case 403:
            return '无权限，请确认服务已开通';
        case 404:
            return '模型或接口不存在，请检查地址和模型 ID';
        case 429:
            return '请求受限，请检查额度或稍后重试';
        case 400:
            return '参数不支持，请检查模型与接入协议';
    }
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) return '请求超时，请稍后重试';
    return status ? '服务请求失败（HTTP ' + status + '）' : '连接失败，请检查网络和接口地址';
}

const googlePage = z.object({
    models: z.array(z.object({ name: z.string(), supportedGenerationMethods: z.array(z.string()).optional() })),
    nextPageToken: z.string().optional()
});
const modelPage = z.object({
    data: z.array(z.object({ id: z.string() })),
    has_more: z.boolean().optional(),
    last_id: z.string().nullish()
});

export async function discoverModels({
    kind,
    baseURL,
    apiKey,
    headers: custom
}: {
    kind: ProviderKind;
    baseURL: string;
    apiKey: string;
    headers?: Record<string, string>;
}) {
    if (!hasModelAuth({ kind, baseURL, apiKey })) return { models: [], error: '未配置 API Key' };
    const google = kind === 'google';
    const anthropic = kind === 'anthropic';
    const headers: Record<string, string> = google
        ? { 'x-goog-api-key': apiKey }
        : anthropic
          ? { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }
          : apiKey
            ? { Authorization: 'Bearer ' + apiKey }
            : {};
    const signal = AbortSignal.timeout(15000);
    const models = new Set<string>();
    try {
        Object.assign(headers, modelHeaders(baseURL, custom));
        // 短标签（如版本号 1）可能是正常模型名的一部分，只排除完整回显。
        const values = Object.values(custom ?? {});
        const secrets = [apiKey, ...headerSecrets(custom)].filter(Boolean);
        const url = new URL(baseURL);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            return { models: [], error: '接口地址无效' };
        const path = url.pathname.replace(/\/+$/, '');
        url.pathname = (anthropic && url.hostname === 'api.anthropic.com' && !path ? '/v1' : path) + '/models';
        const seen = new Set<string>();
        for (let page = 0; page < 20; page++) {
            const response = await fetch(url, { headers, redirect: 'error', signal });
            if (!response.ok) {
                await response.body?.cancel();
                return { models: [], error: modelFailure({ statusCode: response.status }) };
            }
            const body: unknown = await response.json();
            let cursor: string | undefined;
            let ids: string[];
            if (google) {
                const result = googlePage.parse(body);
                ids = result.models
                    .filter(
                        (m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')
                    )
                    .map((m) => m.name.replace(/^models\//, ''));
                cursor = result.nextPageToken;
            } else {
                const result = modelPage.parse(body);
                ids = result.data.map((m) => m.id);
                if (anthropic && result.has_more) cursor = result.last_id ?? undefined;
            }
            for (const id of ids) {
                if (
                    id &&
                    id.length <= 512 &&
                    !values.includes(id) &&
                    !secrets.some((value) => id.includes(value)) &&
                    /^\S+$/u.test(id)
                )
                    models.add(id);
            }
            if (!cursor) return { models: [...models] };
            if (seen.has(cursor)) break;
            seen.add(cursor);
            url.searchParams.set(google ? 'pageToken' : 'after_id', cursor);
        }
        return { models: [...models], error: '列表未完整返回，可手动添加' };
    } catch (error) {
        return {
            models: [],
            error:
                error instanceof z.ZodError || error instanceof SyntaxError
                    ? '该接口未返回标准模型列表'
                    : modelFailure(error)
        };
    }
}
