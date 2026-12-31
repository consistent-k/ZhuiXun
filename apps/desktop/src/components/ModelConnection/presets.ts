import type { ProviderKind } from '@zhuixun/shared';

import { providerEndpoints } from '@/utils/provider-endpoint';

export interface Preset {
    name: string;
    label: string;
    group: '国内' | '海外' | '编程套餐' | '本地' | '自定义';
    kind: ProviderKind;
    baseURL: string;
    portal?: string;
    docs?: string;
}

// 文档与密钥入口只用于外链。实际请求地址仅取 baseURL，不从链接或显示名称推导。
export const presets: Preset[] = [
    {
        name: 'DeepSeek',
        label: 'DeepSeek',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.deepseek.com',
        portal: 'https://platform.deepseek.com/api_keys',
        docs: 'https://api-docs.deepseek.com/'
    },
    {
        name: 'Bailian',
        label: '阿里云百炼（北京）',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: '',
        portal: 'https://bailian.console.aliyun.com',
        docs: 'https://help.aliyun.com/zh/model-studio/base-url'
    },
    {
        name: 'Volcengine',
        label: '火山引擎 · 火山方舟',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
        portal: 'https://console.volcengine.com/ark/region:cn-beijing/apiKey',
        docs: 'https://console.volcengine.com/ark/region%3Acn-beijing/docs/base-url-and-authentication'
    },
    {
        name: 'Zhipu',
        label: '智谱 AI · GLM',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://open.bigmodel.cn/api/paas/v4',
        portal: 'https://open.bigmodel.cn/usercenter/apikeys',
        docs: 'https://docs.bigmodel.cn/cn/guide/start/introduction'
    },
    {
        name: 'Moonshot',
        label: 'Moonshot · Kimi',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.moonshot.cn/v1',
        portal: 'https://platform.kimi.com/console/api-keys',
        docs: 'https://platform.kimi.com/docs/get-api-key'
    },
    {
        name: 'Qianfan',
        label: '百度千帆 · 文心',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://qianfan.baidubce.com/v2',
        portal: 'https://console.bce.baidu.com/iam/#/iam/apikey/list',
        docs: 'https://cloud.baidu.com/doc/qianfan-api/s/Vmwbk715n'
    },
    {
        name: 'Hunyuan',
        label: '腾讯混元',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.hunyuan.cloud.tencent.com/v1',
        portal: 'https://console.cloud.tencent.com/hunyuan/api-key',
        docs: 'https://cloud.tencent.com/document/product/1729/111007'
    },
    {
        name: 'SiliconFlow',
        label: '硅基流动 · SiliconFlow',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.siliconflow.cn/v1',
        portal: 'https://cloud.siliconflow.cn/account/ak',
        docs: 'https://docs.siliconflow.cn/docs/api/chat-completions-post'
    },
    {
        name: 'MiniMax',
        label: 'MiniMax',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.minimax.cn/v1',
        portal: 'https://platform.minimax.cn/user-center/basic-information/interface-key',
        docs: 'https://platform.minimax.cn/docs/api-reference/text-openai-api'
    },
    {
        name: 'StepFun',
        label: '阶跃星辰 · StepFun',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.stepfun.com/v1',
        portal: 'https://platform.stepfun.com/interface-key',
        docs: 'https://platform.stepfun.com/docs/zh/api-reference/chat/chat-completion-create'
    },
    {
        name: 'MiMo',
        label: '小米 MiMo',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.xiaomimimo.com/v1',
        portal: 'https://mimo.mi.com/platform',
        docs: 'https://mimo.mi.com/docs/api/chat/openai-api-post'
    },
    {
        name: 'ModelScope',
        label: '魔搭 · ModelScope',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api-inference.modelscope.cn/v1',
        portal: 'https://modelscope.cn/my/myaccesstoken',
        docs: 'https://github.com/modelscope/hermes-modelscope-api'
    },
    {
        name: 'Spark',
        label: '讯飞星火',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://spark-api-open.xf-yun.com/v1',
        portal: 'https://console.xfyun.cn',
        docs: 'https://www.xfyun.cn/doc/spark/HTTP%E8%B0%83%E7%94%A8%E6%96%87%E6%A1%A3.html'
    },
    {
        name: 'Huawei',
        label: '华为云 ModelArts MaaS',
        group: '国内',
        kind: 'openai-compatible',
        baseURL: 'https://api.modelarts-maas.com/openai/v1',
        portal: 'https://console.huaweicloud.com/modelarts/',
        docs: 'https://support.huaweicloud.com/model-call-maas/model-call-021.html'
    },
    {
        name: 'OpenAI',
        label: 'OpenAI',
        group: '海外',
        kind: 'openai',
        baseURL: providerEndpoints.openai,
        portal: 'https://platform.openai.com/api-keys',
        docs: 'https://developers.openai.com/api/docs/quickstart'
    },
    {
        name: 'Anthropic',
        label: 'Anthropic · Claude',
        group: '海外',
        kind: 'anthropic',
        baseURL: providerEndpoints.anthropic,
        portal: 'https://platform.claude.com/settings/keys',
        docs: 'https://platform.claude.com/docs/en/manage-claude/api-keys'
    },
    {
        name: 'Gemini',
        label: 'Google Gemini',
        group: '海外',
        kind: 'google',
        baseURL: providerEndpoints.google,
        portal: 'https://aistudio.google.com/apikey',
        docs: 'https://ai.google.dev/gemini-api/docs/quickstart'
    },
    {
        name: 'OpenRouter',
        label: 'OpenRouter',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://openrouter.ai/api/v1',
        portal: 'https://openrouter.ai/settings/keys',
        docs: 'https://learn.openrouter.ai/courses/first-request/make-a-request'
    },
    {
        name: 'Vercel',
        label: 'Vercel AI Gateway',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://ai-gateway.vercel.sh/v1',
        portal: 'https://vercel.com/d?to=/[team]/ai-gateway/api-keys',
        docs: 'https://vercel.com/docs/ai-gateway'
    },
    {
        name: 'Requesty',
        label: 'Requesty',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://router.requesty.ai/v1',
        portal: 'https://app.requesty.ai',
        docs: 'https://docs.requesty.ai/quickstart'
    },
    {
        name: 'xAI',
        label: 'xAI · Grok',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://api.x.ai/v1',
        portal: 'https://console.x.ai',
        docs: 'https://docs.x.ai/developers/rest-api-reference/inference/chat'
    },
    {
        name: 'Groq',
        label: 'Groq',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://api.groq.com/openai/v1',
        portal: 'https://console.groq.com/keys',
        docs: 'https://console.groq.com/docs/structured-outputs'
    },
    {
        name: 'Mistral',
        label: 'Mistral AI',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://api.mistral.ai/v1',
        portal: 'https://console.mistral.ai',
        docs: 'https://docs.mistral.ai/getting-started/quickstarts/studio/activate-and-generate-api-key/'
    },
    {
        name: 'Together',
        label: 'Together AI',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://api.together.ai/v1',
        portal: 'https://api.together.ai/settings/api-keys',
        docs: 'https://docs.together.ai/intro'
    },
    {
        name: 'NVIDIA',
        label: 'NVIDIA NIM',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://integrate.api.nvidia.com/v1',
        portal: 'https://build.nvidia.com/settings/api-keys',
        docs: 'https://build.nvidia.com/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning'
    },
    {
        name: 'Cerebras',
        label: 'Cerebras',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://api.cerebras.ai/v1',
        portal: 'https://cloud.cerebras.ai',
        docs: 'https://inference-docs.cerebras.ai/api-reference/authentication'
    },
    {
        name: 'DeepInfra',
        label: 'DeepInfra',
        group: '海外',
        kind: 'openai-compatible',
        baseURL: 'https://api.deepinfra.com/v1/openai',
        portal: 'https://deepinfra.com/dash/api_keys',
        docs: 'https://docs.deepinfra.com/quickstart'
    },
    {
        name: 'ArkCode',
        label: '火山方舟 Coding Plan',
        group: '编程套餐',
        kind: 'openai-compatible',
        baseURL: 'https://ark.cn-beijing.volces.com/api/coding/v3',
        portal: 'https://console.volcengine.com/ark/region:cn-beijing',
        docs: 'https://console.volcengine.com/ark/region%3Acn-beijing/docs/coding-plan-personal-ai-other-tools'
    },
    {
        name: 'MiPlan',
        label: '小米 MiMo Token Plan（中国）',
        group: '编程套餐',
        kind: 'openai-compatible',
        baseURL: 'https://token-plan-cn.xiaomimimo.com/v1',
        portal: 'https://mimo.mi.com/platform',
        docs: 'https://mimo.mi.com/platform/docs/en-US/tokenplan/quick-access'
    },
    {
        name: 'AliCode',
        label: '阿里云百炼 Coding Plan',
        group: '编程套餐',
        kind: 'openai-compatible',
        baseURL: 'https://coding.dashscope.aliyuncs.com/v1',
        portal: 'https://bailian.console.aliyun.com',
        docs: 'https://help.aliyun.com/zh/model-studio/use-chat-client-or-development-tool/'
    },
    {
        name: 'AliToken',
        label: '阿里云百炼 Token Plan（北京）',
        group: '编程套餐',
        kind: 'openai-compatible',
        baseURL: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
        portal: 'https://bailian.console.aliyun.com',
        docs: 'https://help.aliyun.com/zh/model-studio/base-url'
    },
    {
        name: 'Ollama',
        label: 'Ollama',
        group: '本地',
        kind: 'openai-compatible',
        baseURL: 'http://127.0.0.1:11434/v1',
        docs: 'https://docs.ollama.com/openai'
    },
    {
        name: 'LMStudio',
        label: 'LM Studio',
        group: '本地',
        kind: 'openai-compatible',
        baseURL: 'http://127.0.0.1:1234/v1',
        docs: 'https://lmstudio.ai/docs/developer/openai-compat'
    },
    {
        name: 'vLLM',
        label: 'vLLM',
        group: '本地',
        kind: 'openai-compatible',
        baseURL: 'http://127.0.0.1:8000/v1',
        docs: 'https://docs.vllm.ai/en/stable/serving/openai_compatible_server/'
    },
    { name: '', label: '自定义接口', kind: 'openai-compatible', baseURL: '', group: '自定义' }
];
export const groups = ['国内', '海外', '编程套餐', '本地', '自定义'].map((label) => ({
    label,
    options: presets.filter((p) => p.group === label).map((p) => ({ label: p.label, value: p.name }))
}));

export function workspaceURL(id: string) {
    const value = id.trim();
    return /^[a-z0-9-]{1,63}$/i.test(value)
        ? 'https://' + value + '.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
        : '';
}
export function presetName(name: string, names: string[]) {
    if (!name) return '';
    let next = name;
    for (let i = 2; names.includes(next); i++) next = name + '-' + i;
    return next;
}
