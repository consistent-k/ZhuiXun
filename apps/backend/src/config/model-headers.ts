import { validateHeaderName } from 'node:http';

const titleHeaders = new Map([
    ['https://openrouter.ai', 'X-OpenRouter-Title'],
    ['https://ai-gateway.vercel.sh', 'X-Title'],
    ['https://router.requesty.ai', 'X-Title']
]);

const protectedNames = new Set([
    'authorization',
    'x-api-key',
    'x-goog-api-key',
    'proxy-authorization',
    'host',
    'connection',
    'content-length',
    'content-type',
    'transfer-encoding',
    'upgrade',
    'trailer',
    'te',
    'expect',
    'keep-alive',
    'proxy-connection',
    'cookie',
    'set-cookie',
    'accept-encoding',
    'content-encoding',
    '__proto__',
    'prototype',
    'constructor'
]);

export class ModelHeaderError extends Error {}

// 与模型发现的回显过滤共用阈值。短版本号、标签等不应在任意文本内做子串匹配。
export function headerSecrets(headers?: Record<string, string>) {
    return Object.values(headers ?? {}).filter((value) => typeof value === 'string' && value.length >= 8);
}

function titleHeader(baseURL: string) {
    const url = URL.parse(baseURL);
    return url && !url.username && !url.password ? titleHeaders.get(url.origin) : undefined;
}

function reserved(baseURL: string, name: string) {
    const title = titleHeader(baseURL);
    return protectedNames.has(name) || (title && ['http-referer', 'x-title', title.toLowerCase()].includes(name));
}

// 编辑时只传回键名。空值只能沿用同一连接下的同名值，不能把已保存的凭据移到另一个头。
export function customHeaders(baseURL: string, input?: Record<string, string>, saved?: Record<string, string>) {
    if (!input) return saved;
    // HTTP 请求体上限不约束单个提供方的请求头。落盘和实际发送时统一按 UTF-8 字节校验。
    const entries = Object.entries(input);
    if (entries.length > 32) throw new ModelHeaderError('自定义请求头最多 32 个');
    const result = new Map<string, string>();
    const previous = new Map(Object.entries(saved ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    for (const [key, raw] of entries) {
        if (Buffer.byteLength(key) > 128) throw new ModelHeaderError('请求头名称不能超过 128 字节');
        try {
            validateHeaderName(key);
        } catch {
            throw new ModelHeaderError('请求头名称格式无效');
        }
        const name = key.toLowerCase();
        if (reserved(baseURL, name)) throw new ModelHeaderError('该请求头由系统管理，请删除后保存');
        if (result.has(name)) throw new ModelHeaderError('请求头名称不能重复（不区分大小写）');
        const value = raw === '' ? previous.get(name) : raw;
        if (typeof value !== 'string' || !value.trim() || /\p{Cc}/u.test(value))
            throw new ModelHeaderError('请求头值不能为空或包含控制字符');
        if (Buffer.byteLength(value) > 8192) throw new ModelHeaderError('单个请求头值不能超过 8192 字节');
        result.set(name, value.trim());
    }
    return result.size ? Object.fromEntries(result) : undefined;
}

// Node Fetch 将 Header 值作为 ByteString 发送，按 UTF-8 字节构造，避免中文被拒或变成百分号串。
function wireValue(value: string) {
    return Buffer.from(value, 'utf8').toString('latin1');
}

export function modelHeaders(baseURL: string, input?: Record<string, string>) {
    // 本地文件也可能被手工修改，发送前剔除保留字段并重新校验。
    const entries = Object.entries(input ?? {}).filter(([k]) => !reserved(baseURL, k.toLowerCase()));
    const headers = customHeaders(baseURL, Object.fromEntries(entries)) ?? {};
    const title = titleHeader(baseURL);
    if (title) {
        headers['HTTP-Referer'] = 'https://consistent-k.github.io/ZhuiXun/';
        headers[title] = '追寻';
    }
    return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, wireValue(v)]));
}
