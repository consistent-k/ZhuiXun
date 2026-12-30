// 仅处理显示名称。模型选择、搜索与请求始终使用原始 ID。
const families: Record<string, [string, string]> = {
    glm: ['zhipu', 'GLM'],
    kimi: ['kimi', 'Kimi'],
    minimax: ['minimax', 'MiniMax'],
    step: ['stepfun', 'Step'],
    nemotron: ['nvidia', 'Nemotron'],
    llama: ['meta', 'Llama'],
    gpt: ['openai', 'GPT'],
    o1: ['openai', 'o1'],
    o3: ['openai', 'o3'],
    o4: ['openai', 'o4'],
    claude: ['claude', 'Claude'],
    gemini: ['gemini', 'Gemini'],
    deepseek: ['deepseek', 'DeepSeek'],
    qwen: ['qwen', 'Qwen'],
    mistral: ['mistral', 'Mistral'],
    grok: ['grok', 'Grok'],
    doubao: ['doubao', 'Doubao'],
    mimo: ['mimo', 'MiMo'],
    hunyuan: ['hunyuan', 'Hunyuan']
};
const namespaces = new Set([
    'z-ai',
    'zhipuai',
    'moonshotai',
    'minimaxai',
    'minimax',
    'stepfun-ai',
    'nvidia',
    'meta-llama',
    'openai',
    'anthropic',
    'google',
    'deepseek-ai',
    'deepseek',
    'qwen',
    'mistralai',
    'x-ai',
    'xiaomi'
]);
function familyOf(id: string) {
    const key = id.split('-', 1)[0].toLowerCase();
    return Object.hasOwn(families, key) ? families[key] : undefined;
}
export function modelBrand(id: string) {
    if (id.startsWith('openrouter/')) return 'openrouter';
    return familyOf(id.slice(id.lastIndexOf('/') + 1))?.[0] ?? '';
}
export function modelLabel(id: string) {
    if (id === 'openrouter/free') return 'OpenRouter Free';
    const [owner, name, ...more] = id.split('/');
    if (name !== undefined && (!namespaces.has(owner.toLowerCase()) || more.length)) return id;
    const short = name ?? owner;
    const family = familyOf(short);
    if (!family) return id;
    return short
        .replace(/^[^-]+/, family[1])
        .replace(/^Kimi-k(?=\d)/, 'Kimi-K')
        .replace(/^MiniMax-m(?=\d)/, 'MiniMax-M')
        .replace(/-lightning\b/i, '-Lightning')
        .replace(/-flash\b/i, '-Flash')
        .replace(/-pro\b/i, '-Pro')
        .replace(/-preview\b/i, '-Preview')
        .replace(/-oss\b/i, '-OSS')
        .replace(/:free$/, ' · Free');
}
