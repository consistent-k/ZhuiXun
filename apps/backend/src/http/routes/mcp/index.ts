import type { MCPServerItem, MCPServerUpsertInput, MCPToolItem } from '@zhuixun/shared';
import { Hono, type HonoRequest } from 'hono';
import { html } from 'hono/html';

import { oauthCallbackUrl } from '@/config/server';
import { fail, ok } from '@/http/respond';
import type { MCPClientManager, MCPConfigEditor, MCPConnectResult, MCPServerConfig } from '@/modules/mcp';
import { connectorCatalog, createConnectorConfig } from '@/modules/mcp';
import {
    tokenStore,
    getPendingAuth,
    clearOAuthAuthorization,
    startOAuthFlow,
    completeOAuthFlow,
    resolveOAuthState
} from '@/modules/mcp';
import { createLogger } from '@/platform/logging/index';

// 连接异常可能带完整 URL 和展开后的参数。只向客户端返回固定提示。
const CONNECTION_FAILURE = '连接未完成，请检查授权或重试';
const MASK = '••••••••';
const log = createLogger('MCPOAuth');

// HTTP 层只依赖这些公开能力，测试无需伪造含私有状态的完整 manager。
type MCPRouteManager = Pick<
    MCPClientManager,
    | 'getConfigs'
    | 'getAllStatus'
    | 'addServer'
    | 'updateServer'
    | 'removeServer'
    | 'reconnectServer'
    | 'disableServer'
    | 'getServerTools'
>;

// 只将解析请求体时的语法错误归为 400。连接器抛出的 SyntaxError 仍由路由按 500 处理。
async function readServerBody(req: HonoRequest) {
    try {
        const body = await req.json<MCPServerUpsertInput>();
        return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }
}

function parseServerConfig(body: MCPServerUpsertInput, operation: 'create' | 'update'): MCPServerConfig | string {
    const { name, transport, command, args, env, headers, url, disabled, authType, oauth } = body;
    if (headers !== undefined) {
        if (
            !headers ||
            typeof headers !== 'object' ||
            Array.isArray(headers) ||
            Object.values(headers).some((value) => typeof value !== 'string')
        )
            return 'headers 必须为字符串键值对';
        try {
            new Headers(headers);
        } catch {
            return '请求头格式不正确';
        }
    }

    if (!name || !transport) return 'name 和 transport 为必填项';
    if (!['stdio', 'sse', 'streamableHttp'].includes(transport)) {
        return 'transport 必须为 stdio / sse / streamableHttp';
    }
    // 旧的 PUT 支持省略命令；现有配置的启停仍有独立入口。
    if (operation === 'create' && transport === 'stdio' && !command) return 'stdio 模式下 command 为必填项';
    if (transport !== 'stdio' && !url) return `${transport} 模式下 url 为必填项`;

    return {
        name,
        transport,
        command,
        args,
        env,
        headers,
        url,
        disabled: !!disabled,
        authType: authType || 'none',
        oauth
    };
}

export function createMCPRouter(getManager: () => MCPRouteManager | undefined, editor: MCPConfigEditor) {
    const mcp = new Hono();
    // 开发环境的全局错误处理会透传异常消息，MCP 路由不能回显可能含凭据的上游错误。
    mcp.onError((error, c) => {
        // 上游可能抛出带凭据的异常，日志仅记录已知类别，不透传自定义 name 或 message。
        const errorType = ['Error', 'SyntaxError', 'TypeError', 'RangeError', 'AbortError', 'TimeoutError'].includes(
            error.name
        )
            ? error.name
            : 'Error';
        log.error('MCP 请求异常', { method: c.req.method, errorType });
        return fail(c, 500, 'MCP 操作失败，请检查服务配置后重试');
    });

    mcp.get('/api/mcp/apps', (c) =>
        ok(
            c,
            connectorCatalog.filter((app) => app.kind === 'mcp')
        )
    );

    mcp.post('/api/mcp/apps/:id/connect', async (c) => {
        const manager = getManager();
        if (!manager) return fail(c, 503, '服务尚未就绪');
        const id = c.req.param('id');
        if (!connectorCatalog.some((app) => app.id === id && app.kind === 'mcp')) return fail(c, 404, '应用不存在');
        const body = await c.req.json<unknown>().catch(() => null);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(c, 400, '连接参数格式错误');
        const { token } = body as { token?: unknown };
        if (token !== undefined && typeof token !== 'string') return fail(c, 400, '凭证格式错误');
        let config: MCPServerConfig;
        try {
            config = createConnectorConfig(id, token as string | undefined);
        } catch {
            return fail(c, 400, '请输入有效的 Access Token');
        }
        return editor.run<Response>(manager, ({ configs, put }) => {
            const existing = configs.find((item) => item.name === config.name);
            if (existing && existing.connectorId !== id)
                return { response: fail(c, 409, '应用连接名称被自定义 MCP 占用，请先重命名该服务') };
            // 传输错误可能包含完整 URL，内置应用只返回可操作提示，避免泄露 query 中的令牌。
            return put(config, existing?.name, (result) =>
                ok(c, {
                    name: config.name,
                    status: result.ok ? 'connected' : 'failed',
                    error: result.ok ? undefined : CONNECTION_FAILURE
                })
            );
        });
    });

    /** GET /api/mcp/servers — 列出所有 server + 运行时状态 */
    mcp.get('/api/mcp/servers', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const configs = manager.getConfigs();
        const statuses = await manager.getAllStatus();
        await Promise.all(configs.map(({ name }) => tokenStore.prepareCredentials(name)?.catch(() => undefined)));

        const servers: MCPServerItem[] = configs.map((cfg) => {
            const st = statuses.find((s) => s.name === cfg.name);
            const hasTokens = !!tokenStore.getTokens(cfg.name);
            return {
                name: cfg.name,
                connectorId: cfg.connectorId,
                transport: cfg.transport,
                command: cfg.command,
                // 运行态参数和地址可能已展开环境变量。用不可执行的占位文本标记原值。
                args: cfg.connectorId ? undefined : cfg.args?.map(() => MASK),
                env:
                    cfg.connectorId || !cfg.env
                        ? undefined
                        : Object.fromEntries(Object.keys(cfg.env).map((k) => [k, ''])),
                headers:
                    cfg.connectorId || !cfg.headers
                        ? undefined
                        : Object.fromEntries(Object.keys(cfg.headers).map((key) => [key, ''])),
                url: cfg.connectorId || !cfg.url ? undefined : MASK,
                disabled: !!cfg.disabled,
                authType: cfg.authType || 'none',
                oauth:
                    cfg.connectorId || !cfg.oauth
                        ? undefined
                        : { scope: cfg.oauth.scope, clientId: cfg.oauth.clientId },
                authenticated: hasTokens,
                status: st?.status || 'disconnected',
                error: st?.error ? CONNECTION_FAILURE : st?.error,
                toolCount: st?.toolCount || 0
            };
        });

        return ok(c, servers);
    });

    /** POST /api/mcp/servers — 新增 server */
    mcp.post('/api/mcp/servers', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const body = await readServerBody(c.req);
        if (!body) return fail(c, 400, '请求体应为有效的 JSON 对象');
        const config = parseServerConfig(body, 'create');
        if (typeof config === 'string') return fail(c, 400, config);
        const { name } = config;

        return editor.run<Response>(manager, ({ configs, put }) => {
            // 检查重名
            const existing = configs.find((c) => c.name === name);
            if (existing) {
                return { response: fail(c, 409, `Server "${name}" 已存在`) };
            }

            return put(config, undefined, (result) =>
                ok(c, {
                    name,
                    status: result.ok ? 'connected' : 'failed',
                    error: result.ok ? undefined : CONNECTION_FAILURE
                })
            );
        });
    });

    /** PUT /api/mcp/servers/:name — 更新 server */
    mcp.put('/api/mcp/servers/:name', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const oldName = c.req.param('name');
        const body = await readServerBody(c.req);
        if (!body) return fail(c, 400, '请求体应为有效的 JSON 对象');
        const input = parseServerConfig(body, 'update');
        if (typeof input === 'string') return fail(c, 400, input);
        const { name, authType, oauth, headers } = input;

        return editor.run<Response>(manager, ({ configs, put }) => {
            // 如果改了 name，需要检查新名称是否冲突
            if (name !== oldName) {
                const conflicting = configs.find((c) => c.name === name);
                if (conflicting) {
                    return { response: fail(c, 409, `Server "${name}" 已存在`) };
                }
            }

            const oldConfig = configs.find((c) => c.name === oldName);
            if (oldConfig?.connectorId) return { response: fail(c, 400, '内置应用请通过连接弹窗管理') };
            if (!oldConfig) {
                return { response: fail(c, 404, `Server "${oldName}" 不存在`) };
            }

            if (input.url === MASK) input.url = oldConfig.url;
            const sameCommand =
                input.transport === 'stdio' && oldConfig.transport === 'stdio' && input.command === oldConfig.command;
            if (input.args?.includes(MASK)) {
                // 部分替换参数可能改变凭据接收方，旧参数只允许整组原样保留。
                if (
                    !sameCommand ||
                    input.args.length !== oldConfig.args?.length ||
                    input.args.some((arg) => arg !== MASK)
                )
                    return { response: fail(c, 400, '更改命令后请重新填写全部参数') };
                input.args = input.args.map((arg, i) => (arg === MASK ? (oldConfig.args?.[i] ?? '') : arg));
            }
            const keepEnv = sameCommand && JSON.stringify(input.args ?? []) === JSON.stringify(oldConfig.args ?? []);
            if (input.env)
                input.env = Object.fromEntries(
                    Object.entries(input.env).map(([key, value]) => [
                        key,
                        value || (keepEnv ? oldConfig.env?.[key] : '') || ''
                    ])
                );
            else if (keepEnv) input.env = oldConfig.env;
            // 脱敏空值仅可复用同一来源的凭据，不能随服务迁移。
            const sameOrigin =
                input.transport === oldConfig.transport &&
                input.transport !== 'stdio' &&
                !!input.url &&
                !!oldConfig.url &&
                URL.canParse(input.url) &&
                URL.canParse(oldConfig.url) &&
                new URL(input.url).origin !== 'null' &&
                new URL(input.url).origin === new URL(oldConfig.url).origin;
            const previous = sameOrigin ? oldConfig : undefined;
            const config: MCPServerConfig = {
                ...input,
                headers:
                    headers === undefined
                        ? previous?.headers
                        : Object.fromEntries(
                              Object.entries(headers).map(([key, value]) => [
                                  key,
                                  value || previous?.headers?.[key] || ''
                              ])
                          ),
                oauth:
                    authType === 'oauth'
                        ? { ...oauth, clientSecret: oauth?.clientSecret || previous?.oauth?.clientSecret }
                        : undefined
            };
            return put(config, oldName, (result) =>
                ok(c, {
                    name,
                    status: result.ok ? 'connected' : 'failed',
                    error: result.ok ? undefined : CONNECTION_FAILURE
                })
            );
        });
    });

    /** DELETE /api/mcp/servers/:name — 删除 server */
    mcp.delete('/api/mcp/servers/:name', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const name = c.req.param('name');
        return editor.run<Response>(manager, ({ configs, remove }) => {
            if (!configs.some((config) => config.name === name)) {
                return { response: fail(c, 404, `Server "${name}" 不存在`) };
            }

            return remove(name, () => ok(c, { name, deleted: true }));
        });
    });

    /** POST /api/mcp/servers/:name/reconnect — 手动重连 */
    mcp.post('/api/mcp/servers/:name/reconnect', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const name = c.req.param('name');
        const result = await manager.reconnectServer(name);

        return ok(c, {
            name,
            status: result.ok ? 'connected' : 'failed',
            error: result.ok ? undefined : CONNECTION_FAILURE
        });
    });

    /** PATCH /api/mcp/servers/:name/toggle — 切换启用/禁用状态 */
    mcp.patch('/api/mcp/servers/:name/toggle', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const name = c.req.param('name');
        return editor.run<Response>(manager, ({ configs, disable, put }) => {
            const config = configs.find((cfg) => cfg.name === name);
            if (!config) {
                return { response: fail(c, 404, `Server "${name}" 不存在`) };
            }

            const newDisabled = !config.disabled;

            const respond = (result: MCPConnectResult) =>
                ok(c, {
                    name,
                    disabled: newDisabled,
                    status: result.ok ? 'connected' : 'failed',
                    error: result.ok ? undefined : CONNECTION_FAILURE
                });
            return newDisabled
                ? disable(name, () => respond({ name, ok: true }))
                : put({ ...config, disabled: false }, name, respond);
        });
    });

    /** GET /api/mcp/servers/:name/tools — 获取 server 的工具列表 */
    mcp.get('/api/mcp/servers/:name/tools', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const name = c.req.param('name');
        const tools = await manager.getServerTools(name);

        return ok<MCPToolItem[]>(c, tools);
    });

    /** POST /api/mcp/servers/:name/auth — 触发 OAuth 授权流程 */
    mcp.post('/api/mcp/servers/:name/auth', async (c) => {
        const manager = getManager();
        if (!manager) {
            return fail(c, 503, '服务尚未就绪');
        }

        const name = c.req.param('name');
        const config = manager.getConfigs().find((cfg) => cfg.name === name);
        if (!config) {
            return fail(c, 404, `Server "${name}" 不存在`);
        }

        if (config.authType !== 'oauth') {
            return fail(c, 400, `Server "${name}" 未启用 OAuth 认证`);
        }

        if (!config.url) {
            return fail(c, 400, `Server "${name}" 缺少 url 配置`);
        }

        const redirectUrl = oauthCallbackUrl();

        try {
            const result = await startOAuthFlow(
                name,
                config.url,
                redirectUrl,
                {
                    redirect_uris: [redirectUrl],
                    client_name: `追寻 (${name})`,
                    grant_types: ['authorization_code'],
                    response_types: ['code'],
                    scope: config.oauth?.scope
                },
                config.oauth?.scope,
                config.oauth?.clientId,
                c.req.query('force') === '1'
            );

            if (result.authenticated) {
                return ok(c, { authenticated: true });
            }

            if (result.authorizationUrl) {
                return ok(c, { authorizationUrl: result.authorizationUrl });
            }

            return fail(c, 500, '授权流程异常');
        } catch (error) {
            const message = error instanceof Error ? error.name : 'Error';
            log.error('鉴权失败', { server: name, message });
            return fail(c, 500, `授权失败，请检查配置后重试`);
        }
    });

    /** GET /api/mcp/servers/:name/auth/status — 查询 OAuth 授权状态 */
    mcp.get('/api/mcp/servers/:name/auth/status', async (c) => {
        const name = c.req.param('name');
        await tokenStore.prepareCredentials(name)?.catch(() => undefined);
        const pending = getPendingAuth(name);
        const hasTokens = !!tokenStore.getTokens(name);

        return ok(c, {
            authenticated: hasTokens,
            pendingAuthorization: pending ? !pending.completed : false,
            authorizationUrl: pending && !pending.completed ? pending.authorizationUrl : undefined
        });
    });

    /** POST /api/mcp/servers/:name/auth/revoke — 撤销 OAuth token */
    mcp.post('/api/mcp/servers/:name/auth/revoke', async (c) => {
        const name = c.req.param('name');
        try {
            await clearOAuthAuthorization(name);
        } catch {
            return fail(c, 500, '撤销授权未能保存，请重试');
        }
        return ok(c, { revoked: true });
    });

    /** GET /api/mcp/oauth/callback — OAuth 回调端点 */
    mcp.get('/api/mcp/oauth/callback', async (c) => {
        const code = c.req.query('code');
        const state = c.req.query('state');
        const error = c.req.query('error');

        if (error) {
            return c.html(html`
                <html>
                    <body style="font-family:sans-serif;text-align:center;padding:60px">
                        <h2>❌ 授权失败</h2>
                        <p>请检查授权配置后重试。</p>
                        <p>请关闭此页面返回应用。</p>
                    </body>
                </html>
            `);
        }

        if (!code) {
            return c.html(html`
                <html>
                    <body style="font-family:sans-serif;text-align:center;padding:60px">
                        <h2>❌ 缺少授权码</h2>
                        <p>请关闭此页面返回应用。</p>
                    </body>
                </html>
            `);
        }

        // 以随机 state 反查是哪个 server（CSRF 防护）：查不到即视为非法/过期回调
        const serverName = resolveOAuthState(state);

        if (!serverName) {
            return c.html(html`
                <html>
                    <body style="font-family:sans-serif;text-align:center;padding:60px">
                        <h2>⚠️ 无效的 state 参数</h2>
                        <p>无法确定是哪个服务的授权回调，或该请求已过期。</p>
                        <p>请关闭此页面返回应用。</p>
                    </body>
                </html>
            `);
        }

        const manager = getManager();
        const config = manager?.getConfigs().find((cfg) => cfg.name === serverName);

        if (!config) {
            return c.html(html`
                <html>
                    <body style="font-family:sans-serif;text-align:center;padding:60px">
                        <h2>❌ 未找到服务: ${serverName}</h2>
                        <p>请关闭此页面返回应用。</p>
                    </body>
                </html>
            `);
        }

        try {
            await completeOAuthFlow(serverName, code, async () => {
                try {
                    await manager?.reconnectServer(serverName);
                } catch {
                    log.error('鉴权后重连失败', { server: serverName });
                }
            });

            return c.html(html`
                <html>
                    <body style="font-family:sans-serif;text-align:center;padding:60px">
                        <h2>✅ 授权成功</h2>
                        <p>已成功授权 ${serverName}。可以关闭此页面返回应用。</p>
                        <script>
                            setTimeout(() => window.close(), 2000);
                        </script>
                    </body>
                </html>
            `);
        } catch (error) {
            const message = error instanceof Error ? error.name : 'Error';
            log.error('回调 token 交换失败', { server: serverName, message });
            return c.html(html`
                <html>
                    <body style="font-family:sans-serif;text-align:center;padding:60px">
                        <h2>❌ Token 交换失败</h2>
                        <p>请检查授权配置后重试。</p>
                        <p>请关闭此页面返回应用。</p>
                    </body>
                </html>
            `);
        }
    });

    return mcp;
}
