import type { AppSettingsPatch, AppSettingsView, ModelConfigView } from '@zhuixun/shared';
import type { SandboxStatus } from '@zhuixun/shared';
import { generateText } from 'ai';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import { discoverModels, modelFailure } from '@/agent/model/discovery';
import { createModel } from '@/agent/model/provider';
import { runProvider } from '@/agent/tools/builtin/search-providers';
import { hasModelAuth } from '@/config/model-auth';
import { ModelHeaderError } from '@/config/model-headers';
import { normalizeHostPattern } from '@/config/public-url';
import { efforts, reasoningLevels, withReasoningLevels } from '@/config/reasoning';
import {
    addProvider,
    APP_PREFS_DEFAULTS,
    deleteProvider,
    exportSettings,
    getAppSettings,
    getModelSettings,
    getProvider,
    getWebSettings,
    importSettings,
    isValidUserEnvKey,
    isValidWebProxyUrl,
    getSearchSettings,
    validModelEndpoint,
    saveSearchSettings,
    searchConfig,
    listEnvKeys,
    envKeysView,
    listProviders,
    ProviderError,
    removeEnvVar,
    setActiveModel,
    setEnvVar,
    updateAppSettings,
    updateProvider,
    updateWebSettings,
    type AppSettings
} from '@/config/settings-store';
import { fail, ok } from '@/http/respond';
import { getConversationStore } from '@/modules/conversations';
import { getLogger } from '@/platform/logging/index';
import { sandboxProblem } from '@/platform/sandbox';
import { fetchReadablePage, WebAccessError } from '@/platform/web';

const settings = new Hono();
settings.get('/api/settings/sandbox', async (c) => {
    const reason = await sandboxProblem();
    return ok<SandboxStatus>(c, { available: !reason, reason });
});

function badRequest(c: Context, error: z.ZodError) {
    const message = `请求参数不合法: ${error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`;
    return fail(c, 400, message);
}

function serverError(c: Context, message: string, error: unknown) {
    getLogger('Settings').error(message, { err: error });
    return fail(c, 500, `${message}，请查看后端日志`);
}

// ---------- 模型配置（多 provider + 激活选择）----------

const providerKindEnum = z.enum(['openai', 'anthropic', 'google', 'openai-compatible']);
const providerNameRule = z
    .string()
    .min(1)
    .regex(/^[a-zA-Z0-9_-]+$/, '仅支持字母、数字、下划线、连字符');

// apiKey 可选：留空/缺省表示保留后端已存密钥（避免「只改配置却清空 key」）。
// 每模型元信息映射（key=modelName），零单价表示免费，未提供单价不估算。
const reasoningSchema = z
    .object({
        efforts: z
            .array(z.enum(efforts))
            .max(efforts.length)
            .refine((v) => new Set(v).size === v.length, '档位不能重复')
            .optional(),
        default: z.enum(efforts).optional()
    })
    .strict()
    .refine((v) => !v.default || !v.efforts || v.efforts.includes(v.default), '默认强度必须在支持的档位内');
const singleMetaSchema = z.object({
    reasoning: reasoningSchema.optional(),
    contextWindow: z.number().int().positive().optional(),
    attachmentMode: z.enum(['text', 'image']).optional(),
    pricing: z
        .object({
            currency: z.enum(['CNY', 'USD']),
            input: z.number().nonnegative().max(1e9),
            output: z.number().nonnegative().max(1e9)
        })
        .optional()
});
const modelMetaSchema = z.record(z.string(), singleMetaSchema).optional();
const providerCreateSchema = z.object({
    name: providerNameRule,
    kind: providerKindEnum,
    baseURL: z.string().trim().min(1).refine(validModelEndpoint, '模型地址不能包含凭据、查询参数或锚点'),
    apiKey: z.string().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    models: z.array(z.string().min(1)).default([]),
    modelMeta: modelMetaSchema
});
const providerUpdateSchema = z.object({
    name: providerNameRule.optional(),
    kind: providerKindEnum.optional(),
    baseURL: z.string().trim().min(1).refine(validModelEndpoint, '模型地址不能包含凭据、查询参数或锚点').optional(),
    apiKey: z.string().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    models: z.array(z.string().min(1)).optional(),
    modelMeta: modelMetaSchema
});
// 新增、更新与导入也会写入单模型设置，缺省档位时必须按实际协议复核默认值。
function defaultError({ kind, modelMeta, models }: z.infer<typeof providerUpdateSchema>) {
    if (!kind || !modelMeta) return;
    const model = models?.find((id) => {
        const reasoning = modelMeta[id]?.reasoning;
        return reasoning?.default && !reasoningLevels({ kind }, id, reasoning).includes(reasoning.default);
    });
    if (model !== undefined)
        return `模型「${model}」在该协议下不支持当前默认强度，请先在模型设置中清除或修改默认强度。`;
}

const activeModelSchema = z.object({ activeModel: z.string().min(1) });

/** 把 ProviderError 映射为 HTTP 响应；非 ProviderError 交给上层 500。 */
function providerErrorResponse(c: Context, error: unknown): Response | null {
    if (error instanceof ModelHeaderError) return fail(c, 400, error.message);
    if (!(error instanceof ProviderError)) return null;
    const map: Record<string, { code: number; message: string }> = {
        DUPLICATE_PROVIDER: { code: 409, message: 'provider 名称已存在' },
        PROVIDER_NOT_FOUND: { code: 404, message: 'provider 不存在' },
        INVALID_ACTIVE_MODEL: { code: 400, message: '激活模型无效：服务商未配置、缺少密钥或模型不存在' }
    };
    const m = map[error.code];
    return fail(c, m.code, m.message, m.code as 400 | 404 | 409);
}

// 全部 provider（脱敏，无 apiKey）+ 当前激活模型
settings.get('/api/settings/model', (c) => {
    const { activeModel } = getModelSettings();
    return ok<ModelConfigView>(c, { providers: listProviders().map(withReasoningLevels), activeModel });
});

// 只提交目标模型的改动，避免另一个窗口的旧快照覆盖同一服务商下其他模型。
const modelEditSchema = z.union([
    z.object({ model: z.string().min(1), meta: singleMetaSchema }).strict(),
    z.object({ model: z.string().min(1), effort: z.enum(efforts).nullable() }).strict()
]);
settings.put('/api/settings/providers/:name/model', async (c) => {
    const parsed = modelEditSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    const provider = getProvider(c.req.param('name'));
    const { model } = parsed.data;
    if (!provider?.models.includes(model)) return fail(c, 404, '模型不存在');
    const meta = { ...provider.modelMeta?.[model] };
    if ('effort' in parsed.data) {
        const { effort } = parsed.data;
        const levels = meta.reasoning?.efforts;
        meta.reasoning = levels || effort ? { efforts: levels, default: effort ?? undefined } : undefined;
    }
    const next = 'meta' in parsed.data ? parsed.data.meta : meta;
    if (next.reasoning?.default && !reasoningLevels(provider, model, next.reasoning).includes(next.reasoning.default))
        return fail(c, 400, '当前模型不支持此推理强度');
    updateProvider(provider.name, { modelMeta: { ...provider.modelMeta, [model]: next } });
    return ok<ModelConfigView>(c, {
        providers: listProviders().map(withReasoningLevels),
        activeModel: getModelSettings().activeModel
    });
});

settings.post('/api/settings/providers', async (c) => {
    const parsed = providerCreateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    try {
        const error = defaultError(parsed.data);
        if (error) return fail(c, 400, error);
        return ok(c, addProvider({ ...parsed.data, apiKey: parsed.data.apiKey ?? '' }));
    } catch (error) {
        return providerErrorResponse(c, error) ?? serverError(c, '新增 provider 失败', error);
    }
});

settings.put('/api/settings/providers/:name', async (c) => {
    const parsed = providerUpdateSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    try {
        const name = c.req.param('name');
        const current = getProvider(name);
        const error = current && defaultError({ ...current, ...parsed.data });
        if (error) return fail(c, 400, error);
        const provider = updateProvider(name, parsed.data, c.req.query('replacement'));
        if (provider.name !== name || parsed.data.models) await getConversationStore().reconcileModels(name, provider);
        return ok(c, provider);
    } catch (error) {
        return providerErrorResponse(c, error) ?? serverError(c, '更新 provider 失败', error);
    }
});

settings.delete('/api/settings/providers/:name', async (c) => {
    try {
        const name = c.req.param('name');
        const deleted = deleteProvider(name, c.req.query('replacement'));
        if (deleted) await getConversationStore().reconcileModels(name);
        return ok(c, { deleted });
    } catch (error) {
        return providerErrorResponse(c, error) ?? serverError(c, '删除 provider 失败', error);
    }
});

settings.put('/api/settings/model/active', async (c) => {
    const parsed = activeModelSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    try {
        return ok(c, { activeModel: setActiveModel(parsed.data.activeModel) });
    } catch (error) {
        return providerErrorResponse(c, error) ?? serverError(c, '设置激活模型失败', error);
    }
});

settings.post('/api/settings/providers/:name/discover', async (c) => {
    const provider = getProvider(c.req.param('name'));
    if (!provider) return fail(c, 404, 'provider 不存在');
    return ok(c, await discoverModels(provider));
});

// 连通性测试：仅测试已保存的模型，密钥只从对应提供方读取。
const providerTestSchema = z.strictObject({ model: z.string().min(1) });
settings.post('/api/settings/providers/:name/test', async (c) => {
    const parsed = providerTestSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return badRequest(c, parsed.error);
    const provider = getProvider(c.req.param('name'));
    if (!provider) return fail(c, 404, 'provider 不存在');

    const apiKey = provider.apiKey;
    const modelName = parsed.data.model;
    if (!hasModelAuth(provider)) return ok(c, { ok: false, error: '未配置 API Key' });
    if (!provider.models.includes(modelName)) return ok(c, { ok: false, error: '未配置此模型' });

    try {
        const model = createModel({
            kind: provider.kind,
            baseURL: provider.baseURL,
            apiKey,
            headers: provider.headers,
            modelName
        });
        await generateText({
            model,
            prompt: 'ping',
            maxOutputTokens: 1,
            maxRetries: 0,
            abortSignal: AbortSignal.timeout(20000)
        });
        return ok(c, { ok: true });
    } catch (error) {
        return ok(c, { ok: false, error: modelFailure(error) });
    }
});

// ---------- 应用级偏好 ----------

settings.get('/api/settings/app', (c) => {
    return ok<AppSettingsView>(c, getAppSettings());
});

const appWriteSchema = z.object({
    defaultAgentMode: z.enum(['routed', 'progressive']).optional(),
    autoCompactEnabled: z.boolean().optional(),
    autoCompactThreshold: z
        .number()
        .int()
        .min(APP_PREFS_DEFAULTS.autoCompactThresholdMin)
        .max(APP_PREFS_DEFAULTS.autoCompactThresholdMax)
        .optional(),
    maxAgentSteps: z
        .number()
        .int()
        .min(APP_PREFS_DEFAULTS.maxAgentStepsMin)
        .max(APP_PREFS_DEFAULTS.maxAgentStepsMax)
        .optional(),
    repeatErrorLimit: z
        .number()
        .int()
        .min(APP_PREFS_DEFAULTS.repeatErrorLimitMin)
        .max(APP_PREFS_DEFAULTS.repeatErrorLimitMax)
        .optional(),
    modelMaxRetries: z
        .number()
        .int()
        .min(APP_PREFS_DEFAULTS.modelMaxRetriesMin)
        .max(APP_PREFS_DEFAULTS.modelMaxRetriesMax)
        .optional(),
    promptCaching: z.boolean().optional()
}) satisfies z.ZodType<AppSettingsPatch>;

settings.put('/api/settings/app', async (c) => {
    const parsed = appWriteSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    try {
        return ok<AppSettingsView>(c, updateAppSettings(parsed.data));
    } catch (error) {
        getLogger('Settings').error('保存应用设置失败', { err: error });
        return fail(c, 500, '保存应用设置失败，请查看后端日志');
    }
});

// ---------- 导入 / 导出（apiKey 与 env 值不随导出泄漏；导入过滤敏感 env 键）----------

settings.get('/api/settings/export', (c) => {
    return ok(c, exportSettings());
});

/** host 规则：域名或 `*.example.com`；拒绝协议 / 路径 / 端口，避免把 URL 当规则存进去。 */
const webHostRule = z
    .string()
    .trim()
    .min(1)
    .max(253)
    .transform(normalizeHostPattern)
    .refine(Boolean, '仅支持域名或 *.example.com，不要填写协议或端口');

const webWriteSchema = z.object({
    enabled: z.boolean().optional(),
    fetchEnabled: z.boolean().optional(),
    proxyUrl: z.string().trim().max(2048).refine(isValidWebProxyUrl, '请输入不含凭据的 HTTP(S) 代理地址').optional(),
    allowedHosts: z.array(webHostRule).max(200).optional(),
    blockedHosts: z.array(webHostRule).max(200).optional(),
    requireApproval: z.enum(['never', 'always']).optional(),
    timeoutMs: z.number().int().min(1000).max(60_000).optional(),
    maxBytes: z
        .number()
        .int()
        .min(64 * 1024)
        .max(10 * 1024 * 1024)
        .optional(),
    maxChars: z.number().int().min(1000).max(100_000).optional()
});

const envKeyRule = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Z][A-Z0-9_]*$/, '仅支持大写字母、数字、下划线，且以字母开头');
const importSchema = z.object({
    model: z
        .object({
            providers: z
                // 导入省略 models 表示清空。拒绝重名，防止后项继承本批次未经该协议校验的元数据。
                .array(providerCreateSchema)
                .refine(
                    (rows) => new Set(rows.map((row) => row.name)).size === rows.length,
                    '导入文件中服务商名称不能重复'
                )
                .default([]),
            activeModel: z.string().optional()
        })
        .optional(),
    env: z.record(envKeyRule, z.string()).optional(),
    // 更新与导入是同一可写契约；不要让范围/字段在两个入口独立漂移。
    app: appWriteSchema.optional(),
    persona: z
        .object({
            defaultId: z.string().max(80).optional(),
            custom: z
                .array(
                    z.object({
                        id: z.string().min(1).max(80).startsWith('custom_'),
                        name: z.string().max(30),
                        description: z.string().max(100),
                        instruction: z.string().max(2000),
                        createdAt: z.number(),
                        updatedAt: z.number()
                    })
                )
                .max(20)
                .optional()
        })
        .optional(),
    memory: z
        .object({
            enabled: z.boolean().optional(),
            autoExtract: z.boolean().optional(),
            autoDream: z.boolean().optional()
        })
        .optional(),
    web: webWriteSchema.optional()
});

settings.post('/api/settings/import', async (c) => {
    const parsed = importSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    try {
        for (const p of parsed.data.model?.providers ?? []) {
            const error = defaultError({ ...getProvider(p.name), ...p });
            if (error) return fail(c, 400, error);
        }
        importSettings(parsed.data as unknown as AppSettings);
        // 导入同样会替换模型列表，须和逐个编辑一样清理失效绑定。
        try {
            await Promise.all(
                (parsed.data.model?.providers ?? []).map(({ name }) =>
                    getConversationStore().reconcileModels(name, getProvider(name))
                )
            );
        } catch (err) {
            getLogger('Settings').error('清理会话模型引用失败', { err });
            return fail(c, 500, '配置已导入，会话模型引用同步失败，请重新导入');
        }
        // env 注入只在启动时生效：导入的 env 段需重启后端才应用（model / app 立即生效）
        return ok(c, { imported: true, envNeedsRestart: !!parsed.data.env });
    } catch (error) {
        if (error instanceof ModelHeaderError) return fail(c, 400, error.message);
        getLogger('Settings').error('导入配置失败', { err: error });
        return fail(c, 500, '导入配置失败，请查看后端日志');
    }
});

// ---------- 环境变量（settings.json env 段，注入 process.env 供技能/脚本/MCP 读取）----------

const envSetSchema = z.object({ key: envKeyRule, value: z.string() });

// 只回键名，不下发值（对齐 provider apiKey 的 configured 约定；env 段可能含 token 等敏感值）。
settings.get('/api/settings/env', (c) => {
    return ok(c, envKeysView());
});

settings.post('/api/settings/env', async (c) => {
    const parsed = envSetSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    // 二次把关安全敏感键（danger-mode / 鉴权 / CORS），避免经前端打开高危能力。
    if (!isValidUserEnvKey(parsed.data.key)) {
        return fail(c, 400, `环境变量 ${parsed.data.key} 受保护，不可经此设置`);
    }
    try {
        // 新增与修改共用接口。提交前在同一同步调用栈内复查键名，避免旧列表覆盖其他窗口刚保存的值。
        if (c.req.query('createOnly') === 'true' && listEnvKeys().includes(parsed.data.key)) {
            return fail(c, 409, '变量已存在，请从列表修改值');
        }
        setEnvVar(parsed.data.key, parsed.data.value);
        return ok(c, { configured: true });
    } catch (error) {
        return serverError(c, '设置环境变量失败', error);
    }
});

settings.delete('/api/settings/env/:key', (c) => {
    removeEnvVar(c.req.param('key'));
    return ok(c, { removed: true });
});

// 服务配置与 Web 访问分开，永不把原始密钥、远端响应和请求头返回设置页。
settings.get('/api/settings/search', (c) => ok(c, getSearchSettings()));
settings.put('/api/settings/search', async (c) => {
    const body = await c.req.json().catch(() => null);
    try {
        // 比较与同步写入之间不能让出事件循环，否则两个窗口仍能同时覆盖。
        if ((body?.revision ?? '') !== getSearchSettings().revision)
            return fail(c, 409, '搜索配置已被其他窗口修改，请刷新后重试', 409);
        return ok(c, saveSearchSettings(body));
    } catch (error) {
        if (error instanceof Error && !('code' in error)) return fail(c, 400, error.message);
        return fail(c, 500, '保存搜索配置失败');
    }
});
settings.post('/api/settings/search/test', async (c) => {
    const id = (await c.req.json().catch(() => null))?.id;
    const p = searchConfig()?.providers.find((x) => x.id === id);
    if (!p) return fail(c, 400, '请先保存搜索服务');
    const web = getWebSettings();
    if (!web.enabled) return fail(c, 400, '请先开启 Web 访问');
    const start = Date.now();
    const result = await runProvider(p, { query: 'example domain', limit: 3 }, c.req.raw.signal);
    return ok(c, {
        ok: !!result.hits,
        ms: Date.now() - start,
        detail: result.error ?? '返回 ' + result.hits?.length + ' 项结果'
    });
});

settings.get('/api/settings/web', (c) => {
    return ok(c, getWebSettings());
});

settings.put('/api/settings/web', async (c) => {
    const parsed = webWriteSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);
    try {
        return ok(c, updateWebSettings(parsed.data));
    } catch (error) {
        return serverError(c, '保存 Web 访问设置失败', error);
    }
});

const webTestSchema = z.object({ url: z.string().trim().min(1) });

// 连通性测试：走与 WebFetch 完全相同的受控抓取链，但不检查 enabled（便于关闭状态下先验证配置）。
settings.post('/api/settings/web/test', async (c) => {
    const parsed = webTestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return badRequest(c, parsed.error);

    const settings = getWebSettings();
    const startedAt = Date.now();
    try {
        const page = await fetchReadablePage(parsed.data.url, {
            proxyUrl: settings.proxyUrl,
            allowedHosts: settings.allowedHosts,
            blockedHosts: settings.blockedHosts,
            timeoutMs: settings.timeoutMs,
            maxBytes: settings.maxBytes,
            // 测试只需要确认能读到内容，返回少量正文即可
            maxChars: Math.min(settings.maxChars, 2000)
        });
        const title = page.title ? `${page.title} · ` : '';
        return ok(c, {
            ok: true,
            detail: `${title}${page.content.length} 字符${page.truncated ? '（已截断）' : ''}`,
            ms: Date.now() - startedAt
        });
    } catch (error) {
        const detail =
            error instanceof WebAccessError
                ? `${error.code}: ${error.message}`
                : error instanceof Error
                  ? error.message
                  : String(error);
        getLogger('Settings').warn('Web 连通性测试失败', { url: parsed.data.url, detail });
        return ok(c, { ok: false, detail, ms: Date.now() - startedAt });
    }
});

export default settings;
