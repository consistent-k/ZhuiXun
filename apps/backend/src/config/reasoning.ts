import { anthropicModelCapabilities } from '@ai-sdk/anthropic';
import { googleModelCapabilities } from '@ai-sdk/google';
import { openaiModelCapabilities } from '@ai-sdk/openai';
import type { ProviderView, ReasoningEffort, ModelMeta } from '@zhuixun/shared';

import { localEndpoint } from './model-auth';

export const efforts = [
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max'
] as const satisfies readonly ReasoningEffort[];

type Endpoint = Pick<ProviderView, 'kind' | 'baseURL'>;

// 兼容服务按端点与完整模型 ID 匹配，不把某家网关的参数推断应用到同名模型。
const catalog: Record<string, Record<string, ReasoningEffort[]>> = {
    'integrate.api.nvidia.com': { 'z-ai/glm-5.3-flash': ['low', 'high', 'max'] },
    local: Object.fromEntries(
        ['gpt-oss-20b', 'gpt-oss-120b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b'].map((id) => [
            id,
            ['low', 'medium', 'high']
        ])
    )
};

function detect({ kind, baseURL }: Endpoint, id: string): ReasoningEffort[] {
    if (kind === 'openai-compatible') {
        const host = localEndpoint(kind, baseURL) ? 'local' : URL.parse(baseURL)?.hostname;
        const levels = host && catalog[host]?.[id];
        return Array.isArray(levels) ? levels : [];
    }
    const supported: readonly string[] | undefined =
        kind === 'openai'
            ? openaiModelCapabilities(id)?.endpoints.responses?.capabilities.reasoning?.efforts
            : kind === 'anthropic'
              ? anthropicModelCapabilities(id)?.endpoints.messages?.capabilities.reasoning?.efforts
              : googleModelCapabilities(id)?.endpoints.generateContent?.capabilities.reasoning?.efforts;
    return efforts.filter((level) => supported?.includes(level));
}

export function reasoningLevels(endpoint: Endpoint, id: string, reasoning?: ModelMeta['reasoning']): ReasoningEffort[] {
    const custom = reasoning?.efforts;
    return Array.isArray(custom) ? efforts.filter((level) => custom.includes(level)) : detect(endpoint, id);
}

export function withReasoningLevels(provider: ProviderView): ProviderView {
    const levels: [string, ReasoningEffort[]][] = [];
    const detected: [string, ReasoningEffort[]][] = [];
    for (const id of provider.models) {
        const config = provider.modelMeta?.[id]?.reasoning;
        const values = reasoningLevels(provider, id, config);
        if (values.length) levels.push([id, values]);
        if (config?.efforts) detected.push([id, detect(provider, id)]);
    }
    return {
        ...provider,
        ...(levels.length && { reasoningEfforts: Object.fromEntries(levels) }),
        ...(detected.length && { detectedReasoningEfforts: Object.fromEntries(detected) })
    };
}
