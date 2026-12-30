import { anthropicModelCapabilities } from '@ai-sdk/anthropic';
import { googleModelCapabilities } from '@ai-sdk/google';
import { openaiModelCapabilities } from '@ai-sdk/openai';
import type { ProviderView, ReasoningEffort, ModelMeta } from '@zhuixun/shared';

export const efforts = [
    'none',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max'
] as const satisfies readonly ReasoningEffort[];

type Endpoint = Pick<ProviderView, 'kind'>;

function detect({ kind }: Endpoint, id: string): ReasoningEffort[] {
    // 兼容接口没有统一的档位声明，同名模型在不同服务商上也可能不同，仅使用用户显式配置。
    if (kind === 'openai-compatible') return [];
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

// 原生 OpenAI SDK 会忽略未知模型的强度，或将档位映射到内置列表。仅在手动声明时按原值传递。
export function reasoningSettings(model: Endpoint & ModelMeta & { modelName: string }, requested?: ReasoningEffort) {
    const reasoning = requested ?? model.reasoning?.default;
    if (!reasoning || !reasoningLevels(model, model.modelName, model.reasoning).includes(reasoning)) return {};
    if (model.kind === 'openai' && model.reasoning?.efforts)
        return { reasoning, providerOptions: { openai: { forceReasoning: true, reasoningEffort: reasoning } } };
    return { reasoning };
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
