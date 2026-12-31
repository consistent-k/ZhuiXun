import { createHmac, randomBytes } from 'node:crypto';

import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import {
    extractReasoningMiddleware,
    wrapLanguageModel,
    type Instructions,
    type LanguageModel,
    type ModelMessage,
    type SystemModelMessage
} from 'ai';

import { RESPONSE_TIMEOUT_MS } from '@/config/model';
import { modelHeaders } from '@/config/model-headers';
import type { ResolvedModel } from '@/config/types';
import { createLogger } from '@/platform/logging/index';

/**
 * 封装 fetch：
 * 1) 合并 AI SDK 传入的取消信号（init.signal），确保用户点击「停止」时上游请求被正确 abort；
 *    此前无条件覆盖 signal 会丢弃该信号，导致停止无效、上游继续运行。
 * 2) 首包与每次等待响应块独立计时，长流持续有进展即可继续。
 */
export function createTimeoutFetch(timeoutMs: number): typeof fetch {
    return async (input, init) => {
        const controller = new AbortController();
        const timer = setTimeout(
            () => controller.abort(new DOMException('模型响应超时（未在限定时间内返回响应头）', 'TimeoutError')),
            timeoutMs
        );
        const signal = init?.signal ? AbortSignal.any([controller.signal, init.signal]) : controller.signal;
        try {
            // 禁止 307/308 将含会话内容的请求体转发到其他服务，包括免密本机端点。
            const response = await fetch(input, { ...init, signal, redirect: 'error' });
            if (!response.body) return response;
            const reader = response.body.getReader();
            const body = new ReadableStream<Uint8Array>({
                async pull(stream) {
                    // 只计上游读取等待，消费者背压不属于模型超时。
                    const idle = setTimeout(() => {
                        const error = new DOMException('模型响应流空闲超时', 'TimeoutError');
                        controller.abort(error);
                        stream.error(error);
                        void reader.cancel(error).catch(() => undefined);
                    }, timeoutMs);
                    try {
                        const item = await reader.read();
                        if (!signal.aborted) {
                            if (item.done) stream.close();
                            else stream.enqueue(item.value);
                        } else stream.error(signal.reason);
                    } finally {
                        clearTimeout(idle);
                    }
                },
                cancel(reason) {
                    return reader.cancel(reason);
                }
            });
            // fetch 已解码响应体，编码与线长不再适用。新 Response 默认丢失来源信息。
            const headers = new Headers(response.headers);
            headers.delete('content-encoding');
            headers.delete('content-length');
            const wrapped = new Response(body, {
                status: response.status,
                statusText: response.statusText,
                headers
            });
            return Object.defineProperties(wrapped, {
                url: { value: response.url },
                redirected: { value: response.redirected },
                type: { value: response.type }
            });
        } finally {
            clearTimeout(timer);
        }
    };
}

const timeoutFetch = createTimeoutFetch(RESPONSE_TIMEOUT_MS);

// 只探测小错误体。超限或慢速响应交还 SDK，不能等待 tee 的另一支消费完才返回。
async function gatewayError(response: Response) {
    if (!response.body || Number(response.headers.get('content-length')) > 8192) return '';
    const reader = response.clone().body!.getReader();
    const buffer = new Uint8Array(8192);
    let size = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 1000);
    });
    try {
        while (true) {
            const chunk = await Promise.race([reader.read(), expired]);
            if (!chunk) return '';
            if (chunk.done) return new TextDecoder().decode(buffer.subarray(0, size));
            if (size + chunk.value.length > buffer.length) return '';
            buffer.set(chunk.value, size);
            size += chunk.value.length;
        }
    } catch {
        return '';
    } finally {
        clearTimeout(timer);
        void reader.cancel().catch(() => {});
    }
}

// 按连接和模型记住明确拒绝的参数。每次重试至少移除一个选项，最多两次。
type UnsupportedOptions = { usage?: boolean; format?: boolean };
const salt = randomBytes(32);
const unsupported = new Map<string, UnsupportedOptions & { expires: number }>();
function cachedOptions(key: string) {
    const entry = unsupported.get(key);
    if (entry && entry.expires > Date.now()) return entry;
    unsupported.delete(key);
    return undefined;
}
function rememberUnsupported(key: string, removed: UnsupportedOptions) {
    if (!unsupported.has(key) && unsupported.size >= 128) unsupported.delete(unsupported.keys().next().value!);
    unsupported.set(key, { ...cachedOptions(key), ...removed, expires: Date.now() + 3600000 });
}

export function compatibleFetch(key: string): typeof fetch {
    return async (input, init) => {
        const body = init?.body;
        if (typeof body !== 'string') return timeoutFetch(input, init);
        let usage = body.includes('"stream_options"');
        let format = body.includes('"response_format"');
        if (!usage && !format) return timeoutFetch(input, init);

        // 首次成功请求不解析整段对话。仅命中缓存或收到明确的参数错误时才改写顶层字段。
        let request: { stream_options?: { include_usage?: boolean }; response_format?: { type?: string } } | undefined;
        let options = init;
        const omit = (rejected: UnsupportedOptions) => {
            if (!(usage && rejected.usage) && !(format && rejected.format)) return false;
            if (!request) {
                try {
                    request = JSON.parse(body);
                } catch {
                    return false;
                }
            }
            const removed: UnsupportedOptions = {};
            if (rejected.usage && request?.stream_options?.include_usage) {
                delete request.stream_options.include_usage;
                if (!Object.keys(request.stream_options).length) delete request.stream_options;
                removed.usage = true;
                usage = false;
            }
            // 仅移除兼容传输参数，仍由 SDK Output.object 校验完整响应。
            if (rejected.format && request?.response_format?.type === 'json_object') {
                delete request.response_format;
                removed.format = true;
                format = false;
            }
            if (!removed.usage && !removed.format) return false;
            options = { ...init, body: JSON.stringify(request) };
            return removed;
        };
        const cached = cachedOptions(key);
        if (cached) omit(cached);
        while (true) {
            const response = await timeoutFetch(input, options);
            if ((!usage && !format) || (response.status !== 400 && response.status !== 422)) return response;
            const error = await gatewayError(response);
            if (
                !/unsupported|not support|not allowed|unknown (?:field|parameter)|unrecognized|extra inputs are not permitted|不支持/i.test(
                    error
                )
            )
                return response;
            const removed = omit({
                usage: /stream_options|include_usage/i.test(error),
                format: /response_format|json_schema|json_object/i.test(error)
            });
            if (!removed) return response;
            if (removed.format)
                createLogger('Model').warn('兼容网关拒绝 response_format，移除传输参数重试，保留 SDK 结构校验');
            rememberUnsupported(key, removed);
            void response.body?.cancel().catch(() => {});
        }
    };
}

export function createModel(model: ResolvedModel): LanguageModel {
    const headers = modelHeaders(model.baseURL, model.headers);
    switch (model.kind) {
        case 'openai': {
            const openai = createOpenAI({
                baseURL: model.baseURL,
                apiKey: model.apiKey,
                headers,
                fetch: timeoutFetch
            });
            return openai(model.modelName);
        }

        case 'anthropic': {
            const anthropic = createAnthropic({
                baseURL: model.baseURL,
                apiKey: model.apiKey,
                headers,
                fetch: timeoutFetch
            });
            return anthropic(model.modelName);
        }

        case 'google': {
            // Google Gemini 走原生 @ai-sdk/google（生成式语言 API）。baseURL 缺省
            // https://generativelanguage.googleapis.com/v1beta，由前端预填，也可指向代理网关；
            // SDK 会自动拼 /models/<model>:generateContent 并用 x-goog-api-key 鉴权。
            const google = createGoogleGenerativeAI({
                baseURL: model.baseURL,
                apiKey: model.apiKey,
                headers,
                fetch: timeoutFetch
            });
            return google(model.modelName);
        }

        case 'openai-compatible': {
            // 任意 OpenAI 兼容端点（DeepSeek / 千帆 / 通义 / one-api 网关 / 本地 Ollama 等）。
            // 用 createOpenAICompatible 而非 createOpenAI：后者假定严格 OpenAI 语义，
            // 对兼容网关容易出现不兼容；前者只按通用 chat/completions 协议对接。
            // 同一网关不同租户可支持不同参数，缓存只保留本进程的配置摘要。
            const key = createHmac('sha256', salt)
                .update(
                    JSON.stringify([
                        model.baseURL,
                        model.modelName,
                        model.apiKey,
                        Object.entries(headers ?? {}).sort(([a], [b]) => a.localeCompare(b))
                    ])
                )
                .digest('hex');
            const compatible = createOpenAICompatible({
                name: 'openai-compatible',
                includeUsage: !cachedOptions(key)?.usage,
                baseURL: model.baseURL,
                apiKey: model.apiKey,
                headers,
                fetch: compatibleFetch(key)
            });
            return wrapLanguageModel({
                model: compatible(model.modelName),
                middleware: extractReasoningMiddleware({ tagName: 'think' })
            });
        }

        default:
            throw new Error(`Unsupported provider kind: ${model.kind}`);
    }
}

/** Anthropic 显式缓存断点（5 分钟 ephemeral）；单请求上限 4 个，本项目只用 2 个（系统稳定前缀 + 历史末尾）。 */
const ANTHROPIC_CACHE = { anthropic: { cacheControl: { type: 'ephemeral' } } } as const;

/** 是否需要显式打缓存断点：只有 Anthropic 需要，OpenAI / Google / 兼容网关走服务端自动前缀缓存。 */
export function usesExplicitPromptCache(kind: ResolvedModel['kind'], enabled: boolean): boolean {
    return enabled && kind === 'anthropic';
}

/**
 * 把「稳定前缀 + 易变后缀」组装成 agent 的 instructions。
 *
 * Anthropic 缓存顺序是 tools → system → messages，把断点打在稳定前缀末尾即可让工具定义与稳定系统提示
 * 一起命中缓存；易变段（记忆召回 / 日期 / 任务清单）放在断点之后，变化不影响前缀命中。
 * 其它 provider 返回拼接后的字符串，行为与改造前一致。
 */
export function toInstructions(
    parts: { stable: string; volatile: string },
    kind: ResolvedModel['kind'],
    caching: boolean
): Instructions {
    if (!usesExplicitPromptCache(kind, caching)) {
        return [parts.stable, parts.volatile].filter((p, i) => i === 0 || p).join('\n\n');
    }
    const messages: SystemModelMessage[] = [
        { role: 'system', content: parts.stable, providerOptions: ANTHROPIC_CACHE }
    ];
    if (parts.volatile) messages.push({ role: 'system', content: parts.volatile });
    return messages;
}

/**
 * prepareStep 片段：给本步输入的最后一条消息打缓存断点（Anthropic）。
 * 多步工具循环中每一步都把「到目前为止的全部历史」写入缓存，下一步只需为新增的工具结果付费。
 * 不修改原消息对象（AI SDK 会复用历史消息数组）。
 */
export function markLastMessageForCache({
    messages
}: {
    messages: ModelMessage[];
}): { messages: ModelMessage[] } | undefined {
    const last = messages.at(-1);
    if (!last || last.role === 'system') return undefined;
    const marked = {
        ...last,
        providerOptions: {
            ...last.providerOptions,
            anthropic: { ...last.providerOptions?.anthropic, ...ANTHROPIC_CACHE.anthropic }
        }
    } as ModelMessage;
    return { messages: [...messages.slice(0, -1), marked] };
}
