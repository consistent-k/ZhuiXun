export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** provider 接入类型：openai/anthropic/google 走原生 SDK，openai-compatible 走通用兼容适配器。 */
export type ProviderKind = 'openai' | 'anthropic' | 'google' | 'openai-compatible';

/**
 * 单模型元信息（与 provider.models[] 并行的映射，key = 模型名）。
 * 窗口、附件限制和每百万 Token 的标准单价均为选填。
 */
export interface ModelMeta {
    /** 缺省档位为自动识别，空数组禁用调节，未选默认值则让模型自行决定。 */
    reasoning?: { efforts?: ReasoningEffort[]; default?: ReasoningEffort };
    /** 该模型上下文窗口 token 上限；缺省 undefined（未知模型 / 厂内网关不填即降级）。 */
    contextWindow?: number;
    attachmentMode?: 'text' | 'image';
    pricing?: { currency: 'CNY' | 'USD'; input: number; output: number };
}

/** provider 脱敏视图（GET /api/settings/model 返回；无 apiKey，带 configured 标记）。 */
export interface ProviderView {
    /** 按模型 ID 返回当前端点支持的推理档位，缺省不显示选择器。 */
    reasoningEfforts?: Record<string, ReasoningEffort[]>;
    /** 手动覆盖的模型仍返回自动检测结果，便于编辑时恢复自动。 */
    detectedReasoningEfforts?: Record<string, ReasoningEffort[]>;
    name: string;
    kind: ProviderKind;
    baseURL: string;
    /** 该 provider 下可选模型名列表。 */
    models: string[];
    /** 每模型元信息映射（含 contextWindow），下游据此解析激活模型上下文窗口上限。 */
    modelMeta?: Record<string, ModelMeta>;
    /** 后端是否已配置该 provider 的密钥（密钥本身不下发）。 */
    configured: boolean;
    /** 仅返回用户配置的请求头名称，值留在后端。 */
    headerNames?: string[];
}

/** GET /api/settings/model：provider 脱敏视图与激活引用，不包含密钥。 */
export interface ModelConfigView {
    providers: ProviderView[];
    /** 当前激活模型，格式 providerName/modelName。 */
    activeModel?: string;
}
