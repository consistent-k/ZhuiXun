/**
 * OAuth 支持：token 存储 + OAuthClientProvider 实现 + 自定义 OAuth 流程
 *
 * 两种模式：
 * A. 有 registration_endpoint → SDK auth() 自动处理动态注册
 * B. 无 registration_endpoint（如 GitHub）→ 使用 startOAuthFlow() 手动编排
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';

import {
    type OAuthClientProvider,
    discoverOAuthServerInfo,
    startAuthorization,
    exchangeAuthorization,
    registerClient,
    type OAuthServerInfo
} from '@modelcontextprotocol/sdk/client/auth.js';
import type {
    OAuthClientInformationMixed,
    OAuthClientMetadata,
    OAuthTokens
} from '@modelcontextprotocol/sdk/shared/auth.js';

import { SerialQueue, writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';
import { oauthCallbackUrl } from '@/config/server';
import { createLogger } from '@/platform/logging/index';

import { oauthIdentityFingerprint, type OAuthIdentityConfig } from './oauth-identity';

const log = createLogger('MCP:OAuth');

// ── Token Store ──────────────────────────────────────────────

export interface StoredOAuthData {
    oauthCredentialId?: string;
    oauthIdentityFingerprint?: string;
    tokens?: OAuthTokens;
    clientInformation?: OAuthClientInformationMixed;
    codeVerifier?: string;
    discoveryState?: {
        authorizationServerUrl: string;
        resourceMetadataUrl?: string;
        authorizationServerMetadata?: OAuthServerInfo['authorizationServerMetadata'];
    };
}

type AuthorizationSession = Required<Pick<StoredOAuthData, 'discoveryState' | 'clientInformation' | 'codeVerifier'>>;

/**
 * OAuth token 存储：持久化到 ~/.zhuixun/mcp-oauth.json（含 access/refresh token，0600 落盘），
 * 后端重启后复用，无需重新授权。OAuthClientProvider 接口是同步的，故读取在构造时
 * 同步完成（readFileSync），写入先改内存再异步原子落盘（串行队列 + 临时文件 rename）。
 * 文件损坏退化为空存储（重新授权），绝不 crash。
 */
export class OAuthTokenStore {
    private store = new Map<string, StoredOAuthData>();
    private authorizations = new WeakMap<StoredOAuthData, symbol>();
    private authorizationSessions = new WeakMap<StoredOAuthData, AuthorizationSession>();
    private providers = new WeakMap<StoredOAuthData, symbol>();
    private credentialBindings = new WeakMap<StoredOAuthData, Promise<void>>();
    private readonly writes = new SerialQueue();

    // 显式路径便于隔离实例；生产仍默认使用配置层路径，不改变惰性单例语义。
    constructor(
        private filePath = paths.mcpOAuthFile(),
        private readonly resolveConfig: ConfigResolver = () => undefined
    ) {
        this.loadSync();
    }

    private loadSync(): void {
        try {
            const raw = fs.readFileSync(this.filePath, 'utf8');
            const parsed = JSON.parse(raw) as Record<string, StoredOAuthData>;
            for (const [name, data] of Object.entries(parsed)) {
                this.store.set(name, data);
            }
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
                log.warn('读取 OAuth 持久化文件失败，按空存储处理', {
                    err: err instanceof Error ? err.message : err
                });
            }
        }
    }

    private schedulePersist(): Promise<void> {
        const snapshot = JSON.stringify(Object.fromEntries(this.store), null, 2);
        // SDK 写入仍可即发即弃，显式撤销可等待本次写入并报告失败。失败不阻塞后续任务。
        return this.writes.run(async () => {
            try {
                await writeFileAtomic(this.filePath, snapshot, { mode: 0o600 });
                await fsp.chmod(this.filePath, 0o600).catch(() => {});
            } catch (error) {
                log.error('持久化 OAuth 存储失败（内存态仍有效）', {
                    err: error instanceof Error ? error.message : error
                });
                throw error;
            }
        });
    }

    /** 等待已提交的持久化任务，供关闭/验证时确认落盘，不使用轮询或延时猜测。 */
    async flush(): Promise<void> {
        await this.writes.drain();
    }

    private connection(serverName: string): StoredOAuthData {
        const config = this.resolveConfig(serverName);
        const credentialId = config?.oauthCredentialId;
        const fingerprint = oauthIdentityFingerprint(config);
        const existing = this.store.get(serverName);
        if (existing && existing.oauthCredentialId === credentialId) {
            if (existing.oauthIdentityFingerprint === fingerprint) return existing;
            if (fingerprint && !existing.oauthIdentityFingerprint) {
                // 旧版凭据仍按原来的 ID 匹配，首次使用前先持久绑定当前配置。
                existing.oauthIdentityFingerprint = fingerprint;
                const binding = this.schedulePersist();
                this.credentialBindings.set(existing, binding);
                void binding.then(
                    () => this.credentialBindings.delete(existing),
                    () => {
                        this.credentialBindings.delete(existing);
                        if (this.store.get(serverName) === existing) this.store.delete(serverName);
                    }
                );
                return existing;
            }
        }
        const connection: StoredOAuthData = {
            ...(credentialId ? { oauthCredentialId: credentialId } : {}),
            ...(fingerprint ? { oauthIdentityFingerprint: fingerprint } : {})
        };
        this.store.set(serverName, connection);
        return connection;
    }

    prepareCredentials(serverName: string): Promise<void> | undefined {
        return this.credentialBindings.get(this.connection(serverName));
    }

    get(serverName: string): StoredOAuthData {
        const connection = this.connection(serverName);
        return this.credentialBindings.has(connection) ? {} : connection;
    }

    private owns(serverName: string, connection: StoredOAuthData): boolean {
        const config = this.resolveConfig(serverName);
        return (
            this.store.get(serverName) === connection &&
            config?.oauthCredentialId === connection.oauthCredentialId &&
            oauthIdentityFingerprint(config) === connection.oauthIdentityFingerprint
        );
    }

    bindConnection(serverName: string): () => boolean {
        const connection = this.connection(serverName);
        const provider = Symbol();
        this.providers.set(connection, provider);
        return () => this.owns(serverName, connection) && this.providers.get(connection) === provider;
    }

    beginAuthorization(serverName: string): () => boolean {
        const connection = this.connection(serverName);
        this.authorizations.set(connection, Symbol());
        this.authorizationSessions.delete(connection);
        return this.bindAuthorization(serverName);
    }

    bindAuthorization(serverName: string): () => boolean {
        const connection = this.connection(serverName);
        const authorization = this.authorizations.get(connection);
        return () => this.owns(serverName, connection) && this.authorizations.get(connection) === authorization;
    }

    setAuthorizationSession(serverName: string, session: AuthorizationSession): void {
        const connection = this.connection(serverName);
        // 手工授权回调使用已发布的会话，SDK 后续写入的客户端信息和 verifier 互不覆盖。
        this.authorizationSessions.set(connection, structuredClone(session));
        Object.assign(connection, session);
        this.schedulePersist();
    }

    getAuthorizationSession(serverName: string): StoredOAuthData {
        const connection = this.get(serverName);
        return this.authorizationSessions.get(connection) ?? connection;
    }

    publishAuthorizationTokens(serverName: string, tokens: OAuthTokens): void {
        // 重连可能还在关闭旧 SDK 客户端。手工授权发布后，旧客户端失去凭据写入权。
        this.providers.delete(this.connection(serverName));
        this.setTokens(serverName, tokens);
    }

    setTokens(serverName: string, tokens: OAuthTokens): void {
        this.connection(serverName).tokens = tokens;
        this.schedulePersist();
    }

    getTokens(serverName: string): OAuthTokens | undefined {
        return this.get(serverName).tokens;
    }

    setClientInformation(serverName: string, info: OAuthClientInformationMixed): void {
        this.connection(serverName).clientInformation = info;
        this.schedulePersist();
    }

    getClientInformation(serverName: string): OAuthClientInformationMixed | undefined {
        return this.get(serverName).clientInformation;
    }

    setCodeVerifier(serverName: string, verifier: string): void {
        this.connection(serverName).codeVerifier = verifier;
        this.schedulePersist();
    }

    getCodeVerifier(serverName: string): string | undefined {
        return this.get(serverName).codeVerifier;
    }

    setDiscoveryState(serverName: string, state: NonNullable<StoredOAuthData['discoveryState']>): void {
        this.connection(serverName).discoveryState = state;
        this.schedulePersist();
    }

    getDiscoveryState(serverName: string): StoredOAuthData['discoveryState'] {
        return this.get(serverName).discoveryState;
    }

    clear(serverName: string): Promise<void> {
        this.store.delete(serverName);
        return this.schedulePersist();
    }
}

let tokenStoreSingleton: OAuthTokenStore | null = null;

/** 延迟实例化：构造时会读盘，需晚于 bootstrap-settings 解析路径覆盖。 */
function getTokenStore(): OAuthTokenStore {
    if (!tokenStoreSingleton)
        tokenStoreSingleton = new OAuthTokenStore(paths.mcpOAuthFile(), (name) => getConfigForServer(name));
    return tokenStoreSingleton;
}

/** 兼容既有以属性方式访问的调用点，惰性转发到单例。 */
export const tokenStore = {
    get: (name: string) => getTokenStore().get(name),
    setTokens: (name: string, t: OAuthTokens) => getTokenStore().setTokens(name, t),
    getTokens: (name: string) => getTokenStore().getTokens(name),
    setClientInformation: (name: string, i: OAuthClientInformationMixed) =>
        getTokenStore().setClientInformation(name, i),
    getClientInformation: (name: string) => getTokenStore().getClientInformation(name),
    setCodeVerifier: (name: string, v: string) => getTokenStore().setCodeVerifier(name, v),
    getCodeVerifier: (name: string) => getTokenStore().getCodeVerifier(name),
    setDiscoveryState: (
        name: string,
        s: {
            authorizationServerUrl: string;
            resourceMetadataUrl?: string;
            authorizationServerMetadata?: OAuthServerInfo['authorizationServerMetadata'];
        }
    ) => getTokenStore().setDiscoveryState(name, s),
    getDiscoveryState: (name: string) => getTokenStore().getDiscoveryState(name),
    bindConnection: (name: string) => getTokenStore().bindConnection(name),
    beginAuthorization: (name: string) => getTokenStore().beginAuthorization(name),
    bindAuthorization: (name: string) => getTokenStore().bindAuthorization(name),
    setAuthorizationSession: (name: string, session: AuthorizationSession) =>
        getTokenStore().setAuthorizationSession(name, session),
    getAuthorizationSession: (name: string) => getTokenStore().getAuthorizationSession(name),
    publishAuthorizationTokens: (name: string, tokens: OAuthTokens) =>
        getTokenStore().publishAuthorizationTokens(name, tokens),
    prepareCredentials: (name: string) => getTokenStore().prepareCredentials(name),
    clear: (name: string) => getTokenStore().clear(name),
    flush: () => getTokenStore().flush()
};

// ── Pending Authorization ────────────────────────────────────

const pendingAuth = new Map<string, { authorizationUrl: string; completed: boolean }>();

export function setPendingAuth(serverName: string, authorizationUrl: string): void {
    pendingAuth.set(serverName, { authorizationUrl, completed: false });
}

export function getPendingAuth(serverName: string): { authorizationUrl: string; completed: boolean } | undefined {
    return pendingAuth.get(serverName);
}

export function completePendingAuth(serverName: string): void {
    const pending = pendingAuth.get(serverName);
    if (pending) {
        pending.completed = true;
    }
}

export function clearPendingAuth(serverName: string): void {
    pendingAuth.delete(serverName);
}

// ── OAuth state（CSRF 防护）─────────────────────────────────
// state 用随机值而非可预测的 `mcp_<name>`：回调时以 state 反查 server，
// 查不到即拒绝，防止伪造/重放回调。授权发起时登记，完成或撤销时清除。

const oauthStateToServer = new Map<string, string>();

function clearOAuthStates(serverName: string): void {
    for (const [state, name] of oauthStateToServer) {
        if (name === serverName) oauthStateToServer.delete(state);
    }
}

/** 以回调带回的 state 反查并原子消费；未登记返回 undefined，保留既有无时限语义。 */
export function resolveOAuthState(state: string | undefined): string | undefined {
    if (!state) return undefined;
    const serverName = oauthStateToServer.get(state);
    // 必须在 await token exchange 之前消费，避免并发回调用同一 state 重放。
    // exchange 失败需重新发起授权。
    oauthStateToServer.delete(state);
    return serverName;
}

// ── OAuthClientProvider ──────────────────────────────────────

export class MCPOAuthProvider implements OAuthClientProvider {
    private _authorizationUrl?: URL;
    private readonly isCurrent: () => boolean;

    constructor(
        private serverName: string,
        private _redirectUrl: string | URL,
        private _clientMetadata: OAuthClientMetadata,
        private store: Pick<
            typeof tokenStore,
            | 'bindConnection'
            | 'getClientInformation'
            | 'setClientInformation'
            | 'getTokens'
            | 'setTokens'
            | 'getCodeVerifier'
            | 'setCodeVerifier'
        > = tokenStore
    ) {
        this.isCurrent = store.bindConnection(serverName);
    }

    get redirectUrl(): string | URL {
        return this._redirectUrl;
    }

    get clientMetadata(): OAuthClientMetadata {
        return this._clientMetadata;
    }

    clientInformation(): OAuthClientInformationMixed | undefined {
        return this.isCurrent() ? this.store.getClientInformation(this.serverName) : undefined;
    }

    saveClientInformation(clientInformation: OAuthClientInformationMixed): void {
        if (this.isCurrent()) this.store.setClientInformation(this.serverName, clientInformation);
    }

    tokens(): OAuthTokens | undefined {
        return this.isCurrent() ? this.store.getTokens(this.serverName) : undefined;
    }

    saveTokens(tokens: OAuthTokens): void {
        if (this.isCurrent()) this.store.setTokens(this.serverName, tokens);
    }

    redirectToAuthorization(authorizationUrl: URL): void {
        if (this.isCurrent()) this._authorizationUrl = authorizationUrl;
    }

    saveCodeVerifier(codeVerifier: string): void {
        if (this.isCurrent()) this.store.setCodeVerifier(this.serverName, codeVerifier);
    }

    codeVerifier(): string {
        const verifier = this.isCurrent() ? this.store.getCodeVerifier(this.serverName) : undefined;
        if (!verifier) {
            throw new Error(`No code verifier stored for server "${this.serverName}"`);
        }
        return verifier;
    }

    get authorizationUrl(): URL | undefined {
        return this.isCurrent() ? this._authorizationUrl : undefined;
    }
}

// ── Custom OAuth Flow (不依赖动态注册) ─────────────────────

export interface OAuthFlowResult {
    authorizationUrl?: string;
    authenticated?: boolean;
}

function assertCurrentAuthorization(isCurrent: () => boolean): void {
    if (!isCurrent()) throw new Error('授权已失效，请重新发起授权');
}

/** 只注入 SDK 与存储边界，离线验证仍执行真实 OAuth 编排；默认入口保留原单例。 */
export function createOAuthFlow({
    store = tokenStore,
    sdk = { discoverOAuthServerInfo, startAuthorization, exchangeAuthorization, registerClient }
}: {
    store?: typeof tokenStore;
    sdk?: Pick<
        {
            discoverOAuthServerInfo: typeof discoverOAuthServerInfo;
            startAuthorization: typeof startAuthorization;
            exchangeAuthorization: typeof exchangeAuthorization;
        },
        'discoverOAuthServerInfo' | 'startAuthorization' | 'exchangeAuthorization'
    > & { registerClient?: typeof registerClient };
} = {}) {
    /**
     * 执行 OAuth 授权码流程，兼容动态注册与预注册客户端。
     *
     * 流程：
     * 1. Discovery OAuth 元数据
     * 2. 生成 PKCE + authorizationUrl
     * 3. 返回 authorizationUrl 给调用方（前端打开浏览器）
     * 4. 用户授权后回调带 code → 调用 completeOAuthFlow() 完成
     */
    async function startOAuthFlow(
        serverName: string,
        serverUrl: string,
        redirectUrl: string,
        clientMetadata: OAuthClientMetadata,
        scope?: string,
        clientId?: string,
        force = false
    ): Promise<OAuthFlowResult> {
        const existingTokens = force ? undefined : store.getTokens(serverName);
        if (existingTokens?.access_token) {
            return { authenticated: true };
        }
        const clearing = force ? clearOAuthAuthorization(serverName) : undefined;
        const isCurrent = store.beginAuthorization(serverName);
        if (clearing) {
            await clearing.catch(() => {
                throw new Error('撤销现有授权失败，请重试');
            });
            assertCurrentAuthorization(isCurrent);
        } else {
            const binding = store.prepareCredentials(serverName);
            if (binding) {
                await binding;
                assertCurrentAuthorization(isCurrent);
                if (store.getTokens(serverName)?.access_token) return { authenticated: true };
            }
            clearPendingAuth(serverName);
            clearOAuthStates(serverName);
        }

        // 1. Discovery
        const serverInfo = await sdk.discoverOAuthServerInfo(serverUrl);
        assertCurrentAuthorization(isCurrent);
        const authServerUrl = serverInfo.authorizationServerUrl;
        const metadata = serverInfo.authorizationServerMetadata;

        const hasRegistration = !!metadata?.registration_endpoint;

        // Linear 等应用使用动态注册；仍走同一 PKCE/state 回调，避免另建无 CSRF 保护的授权通道。
        const fakeClientInfo: OAuthClientInformationMixed = hasRegistration
            ? await (sdk.registerClient ?? registerClient)(authServerUrl, { metadata, clientMetadata, scope })
            : {
                  client_id: clientId || 'alias',
                  ...(getConfigForServer(serverName)?.oauth?.clientSecret
                      ? { client_secret: getConfigForServer(serverName)!.oauth!.clientSecret }
                      : {})
              };

        // 生成 authorization URL + PKCE，完成后同一次发布会话材料和待授权状态。
        assertCurrentAuthorization(isCurrent);
        const state = `mcp_${serverName}_${crypto.randomUUID()}`;
        const { authorizationUrl, codeVerifier } = await sdk.startAuthorization(authServerUrl, {
            metadata: metadata || undefined,
            clientInformation: fakeClientInfo,
            redirectUrl,
            scope,
            state,
            ...(serverInfo.resourceMetadata?.resource ? { resource: serverInfo.resourceMetadata.resource } : {})
        });
        assertCurrentAuthorization(isCurrent);
        store.setAuthorizationSession(serverName, {
            discoveryState: {
                authorizationServerUrl: authServerUrl,
                resourceMetadataUrl: serverInfo.resourceMetadata?.resource,
                ...(metadata ? { authorizationServerMetadata: metadata } : {})
            },
            clientInformation: fakeClientInfo,
            codeVerifier
        });
        const url = authorizationUrl.toString();
        oauthStateToServer.set(state, serverName);
        setPendingAuth(serverName, url);
        return { authorizationUrl: url };
    }

    /**
     * 完成 OAuth 流程：用 authorization code 换取 token。
     */
    async function completeOAuthFlow(
        serverName: string,
        authorizationCode: string,
        onAuthorized?: () => Promise<void>
    ): Promise<OAuthTokens> {
        const isCurrent = store.bindAuthorization(serverName);
        const {
            discoveryState,
            clientInformation: clientInfo,
            codeVerifier
        } = store.getAuthorizationSession(serverName);
        if (!discoveryState) {
            throw new Error(`No discovery state for server "${serverName}", please start auth flow first`);
        }

        if (!clientInfo) {
            throw new Error(`No client information for server "${serverName}"`);
        }

        if (!codeVerifier) {
            throw new Error(`No code verifier for server "${serverName}"`);
        }

        getConfigForServer(serverName);
        const redirectUrl = oauthCallbackUrl();

        const tokens = await sdk.exchangeAuthorization(discoveryState.authorizationServerUrl, {
            clientInformation: clientInfo,
            authorizationCode,
            codeVerifier,
            redirectUri: redirectUrl,
            ...(discoveryState.authorizationServerMetadata
                ? { metadata: discoveryState.authorizationServerMetadata }
                : {}),
            ...(discoveryState.resourceMetadataUrl ? { resource: discoveryState.resourceMetadataUrl } : {})
        });

        assertCurrentAuthorization(isCurrent);
        store.publishAuthorizationTokens(serverName, tokens);
        completePendingAuth(serverName);
        // 同步交接给当前连接，避免回调返回后才为同名替换服务启动重连。
        await onAuthorized?.();

        return tokens;
    }

    function clearOAuthAuthorization(serverName: string): Promise<void> {
        const clearing = store.clear(serverName);
        clearPendingAuth(serverName);
        clearOAuthStates(serverName);
        return clearing;
    }

    return { startOAuthFlow, completeOAuthFlow, clearOAuthAuthorization };
}

export const { startOAuthFlow, completeOAuthFlow, clearOAuthAuthorization } = createOAuthFlow();

// 临时引用，避免循环依赖
type ConfigResolver = (name: string) => (OAuthIdentityConfig & { oauthCredentialId?: string }) | undefined;

let getConfigForServer: ConfigResolver = () => undefined;

export function setConfigResolver(resolver: ConfigResolver): void {
    getConfigForServer = resolver;
}
