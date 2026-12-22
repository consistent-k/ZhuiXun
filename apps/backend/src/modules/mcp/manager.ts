import { execFile } from 'node:child_process';

import { createMCPClient, type MCPClient } from '@ai-sdk/mcp';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { MCPServerStatusType, MCPServerUpsertInput, MCPTransport } from '@zhuixun/shared';

import { oauthCallbackUrl } from '@/config/server';
import { buildStdioEnv, resolveStdioLaunch } from '@/platform/child-runtime';
import { createLogger } from '@/platform/logging/index';

import { MCPOAuthProvider, tokenStore } from './oauth';

const log = createLogger('MCP');

/** 透出 AI SDK 的 MCP 客户端类型，供 adapter 等消费方按需引用 */
export type { MCPClient };

/** 服务端配置在公开写入字段上增加内部连接器归属，不作为列表视图返回。 */
export interface MCPServerConfig extends MCPServerUpsertInput {
    connectorId?: string;
    oauthCredentialId?: string;
}

export interface MCPConnectResult {
    name: string;
    ok: boolean;
    error?: string;
}

export interface MCPServerStatus {
    name: string;
    transport: MCPTransport;
    status: MCPServerStatusType;
    error?: string;
    toolCount: number;
    disabled: boolean;
}

export class MCPClientManager {
    // shutdown 的外层限时短于默认握手。立即关闭未登记的 transport 以唤醒等待中的 SDK。
    private openingTransports = new Set<{ close(): Promise<void> }>();
    private pending = new Set<Promise<MCPConnectResult>>();
    private clients = new Map<string, MCPClient>();
    private connectionAttempts = new Map<string, symbol>();
    private closingConnections = new Map<string, Promise<void>>();
    /**
     * stdio 传输句柄（server name → transport）。保留引用只为在关闭时拿到子进程 pid 做
     * Windows 进程树兜底清理：stdio server 配成裸 `node`/`npx` 时走内部 Electron 二进制
     * (ELECTRON_RUN_AS_NODE)，子进程名即 `追寻.exe`；若退出时不终止，会残留无窗口的
     * `追寻.exe` 后台进程，使 NSIS 安装器误判「应用仍在运行」而拒绝覆盖安装。
     * sse/streamableHttp 无子进程，不入表。
     */
    private stdioTransports = new Map<string, StdioClientTransport>();
    private results: MCPConnectResult[] = [];
    private configs: MCPServerConfig[];
    private healthCheckTimer: ReturnType<typeof setTimeout> | undefined;
    private connectionRound = 0;
    private healthCheckRound?: symbol;
    /** 在途自动重连：server name → { attempts, timer }，用于指数退避与并发保护 */
    private reconnecting = new Map<string, { attempts: number; timer: ReturnType<typeof setTimeout> }>();
    /** 自动重连退避参数 */
    private static readonly RECONNECT_BASE_MS = 1_000;
    private static readonly RECONNECT_MAX_MS = 30_000;
    private static readonly RECONNECT_MAX_ATTEMPTS = 8;

    constructor(configs: MCPServerConfig[]) {
        // 配置是 manager 独占的数据，外部修改嵌套凭证/参数不能改变后续连接。
        this.configs = structuredClone(configs);
    }

    /** 连接全部 MCP 服务，返回逐台结果（失败不抛，由调用方决定是否降级） */
    async connectAll(): Promise<MCPConnectResult[]> {
        this.results = [];
        const round = ++this.connectionRound;
        for (const config of [...this.configs]) {
            // 停机时同时取消尚未开始的后续连接，不能只清理当前在途的客户端。
            if (round !== this.connectionRound) break;
            if (!this.configs.includes(config)) continue;
            if (config.disabled) {
                log.info('跳过（已禁用）', { server: config.name });
                continue;
            }
            // 首次连接与运行时重连必须走同一路径，否则 Electron node 环境和 stdio 退出句柄会漂移。
            await this.connectOne(config);
        }

        return this.getResults();
    }

    getResults(): MCPConnectResult[] {
        // 健康判定只读取内部结果；调用方拿到快照，不能改写成功/失败状态。
        return structuredClone(this.results);
    }

    /**
     * 汇总连接状态：
     * - 没有配置任何服务 → ok（本来就不期待连接）
     * - 全部成功 → ok
     * - 部分成功 → degraded
     * - 全部失败 → failed
     */
    getStatus(): 'ok' | 'degraded' | 'failed' {
        if (this.results.length === 0) return 'ok';

        const failed = this.results.filter((r) => !r.ok);
        if (failed.length === 0) return 'ok';
        if (failed.length === this.results.length) return 'failed';
        return 'degraded';
    }

    getClient(serverName: string): MCPClient | undefined {
        return this.clients.get(serverName);
    }

    /** 获取所有已连接的服务器名称 */
    getConnectedServers(): string[] {
        return Array.from(this.clients.keys());
    }

    /** 获取指定服务器的所有工具列表 */
    async getServerTools(
        serverName: string
    ): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>> {
        const client = this.clients.get(serverName);
        if (!client) {
            log.warn('服务未连接', { server: serverName });
            return [];
        }

        try {
            const result = await client.listTools();
            return result.tools.map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.inputSchema
            }));
        } catch (error) {
            log.error('列出工具失败', {
                server: serverName,
                err: this.configs.find((item) => item.name === serverName)?.connectorId ? '应用工具发现失败' : error
            });
            return [];
        }
    }

    async disconnectAll(): Promise<void> {
        this.connectionRound++;
        this.stopHealthCheck();
        for (const name of [...this.reconnecting.keys()]) this.cancelReconnect(name);
        this.connectionAttempts.clear();
        // 并行关闭：SDK 的 stdio close() 最坏要走「等 stdin 关闭 2s → SIGTERM 2s → SIGKILL」，
        // 串行累加会轻松超过宿主的退出兜底窗口；并行后整体≈单台最慢的一台。allSettled 保证
        // 任一台抛错不中断其余。
        await Promise.allSettled([
            ...Array.from(this.openingTransports, (t) => Promise.resolve().then(() => t.close?.())),
            ...this.pending,
            ...this.closingConnections.values(),
            ...[...this.clients].map(([name, client]) => this.closeOne(name, client))
        ]);
        this.clients.clear();
        this.stdioTransports.clear();
    }

    /** 关闭单台连接：取 pid → Windows 强制终止进程树（兜底孙进程）→ client.close()（清理传输状态）。 */
    private async closeOne(name: string, client: MCPClient): Promise<void> {
        // 关闭前先取 stdio 子进程 pid：client.close() 成功后 transport._process 会被置空、pid 读不到。
        const pid = this.stdioTransports.get(name)?.pid ?? undefined;
        // Windows 兜底：client.close() 只 kill 直属子进程，npx 这类会再派生孙进程
        // (node → 实际 server，均为 ELECTRON_RUN_AS_NODE 的 追寻.exe)，父进程被终止后孙进程
        // 会变孤儿残留、被 NSIS 安装器误判应用在运行。taskkill /T 连整棵树一起终止；且进程被强制终止后
        // 其 'close' 事件会立即触发，使 client.close() 内的优雅等待立刻返回，不必空耗到 4s。
        await Promise.allSettled([
            this.killProcessTreeOnWindows(pid, name),
            client.close().catch((error) => log.warn('关闭失败', { server: name, err: error }))
        ]);
    }

    /**
     * 仅 Windows：按 pid 强制终止整棵进程树（taskkill /T /F）。非 Windows / 无 pid 直接返回。
     * 永不抛错——清理尽力而为，失败只告警（进程可能已随 client.close() 正常退出）。
     */
    private killProcessTreeOnWindows(pid: number | undefined, serverName: string): Promise<void> {
        if (process.platform !== 'win32' || !pid) return Promise.resolve();
        return new Promise<void>((resolve) => {
            execFile('taskkill', ['/PID', String(pid), '/T', '/F'], (error) => {
                // 非 0 退出常见于进程已不存在（已被正常终止），属正常情况，debug 即可。
                if (error) log.debug('taskkill 进程树（可能已退出）', { server: serverName, pid, err: error.message });
                resolve();
            });
        });
    }

    /**
     * 启动定期健康检查。
     * 每隔 intervalMs 对所有已连接的 server 调用 ping，失败则标记为 disconnected 并从 clients 中移除。
     *
     * 用递归 setTimeout 而非 setInterval(async …)：后者在单次 ping 慢于 intervalMs 时会让多个 tick
     * 交叠执行，并在 await 间隙修改正被遍历的 clients。递归 setTimeout 保证「上一轮跑完再排下一轮」。
     */
    startHealthCheck(intervalMs = 60_000): void {
        this.stopHealthCheck();
        // 停止后立即重启时，旧探针仍可能返回；布尔开关无法区分新旧轮次。
        const round = Symbol();
        this.healthCheckRound = round;

        const tick = async () => {
            // 遍历快照：await 期间可能删改 clients
            for (const [name, client] of [...this.clients]) {
                if (this.healthCheckRound !== round) return;
                if (this.clients.get(name) !== client) continue;
                try {
                    // AI SDK 的轻量 MCP 客户端没有 ping；用一次 listTools 作为存活探针
                    await client.listTools();
                } catch (error) {
                    if (this.healthCheckRound !== round || this.clients.get(name) !== client) continue;
                    log.warn('健康检查失败，断开连接并尝试自动重连', {
                        server: name,
                        error: this.configs.find((item) => item.name === name)?.connectorId
                            ? '应用连接健康检查失败'
                            : error instanceof Error
                              ? error.message
                              : String(error)
                    });
                    try {
                        await client.close();
                    } catch {
                        // 忽略关闭错误
                    }
                    // 关闭客户端本身可能跨越停机，此时不能再排一次重连。
                    if (this.healthCheckRound !== round || this.clients.get(name) !== client) continue;
                    this.clients.delete(name);
                    this.stdioTransports.delete(name);
                    // 更新 results 状态
                    const existing = this.results.find((r) => r.name === name);
                    if (existing) {
                        existing.ok = false;
                        existing.error = error instanceof Error ? error.message : 'Health check failed';
                    }
                    // 指数退避自动重连（禁用的 server 不重连）
                    this.scheduleReconnect(name);
                }
            }
            // 上一轮结束后再排下一轮（仅当前轮次可续排）
            if (this.healthCheckRound === round) {
                this.healthCheckTimer = setTimeout(tick, intervalMs);
            }
        };

        this.healthCheckTimer = setTimeout(tick, intervalMs);
    }

    /** 停止定期健康检查 */
    stopHealthCheck(): void {
        this.healthCheckRound = undefined;
        if (this.healthCheckTimer) {
            clearTimeout(this.healthCheckTimer);
            this.healthCheckTimer = undefined;
        }
    }

    /**
     * 为掉线的 server 安排一次指数退避自动重连。
     * - 同一 server 同时只有一个重连循环（并发保护）。
     * - 禁用 / 已不在配置中的 server 不重连。
     * - 成功即清空重连状态；达最大次数后放弃，保留 failed 状态与手动重连入口。
     */
    private scheduleReconnect(name: string): void {
        const config = this.configs.find((c) => c.name === name);
        if (!config || config.disabled) return;
        if (this.reconnecting.has(name)) return; // 已有在途重连循环

        const attempt = (attempts: number): void => {
            const delay = Math.min(
                MCPClientManager.RECONNECT_BASE_MS * 2 ** attempts,
                MCPClientManager.RECONNECT_MAX_MS
            );
            const timer = setTimeout(async () => {
                // 期间可能被禁用/移除
                const cur = this.configs.find((c) => c.name === name);
                if (!cur || cur.disabled) {
                    this.reconnecting.delete(name);
                    return;
                }
                log.info('自动重连中', { server: name, attempt: attempts + 1 });
                this.results = this.results.filter((r) => r.name !== name);
                const result = await this.connectOne(cur);
                if (this.reconnecting.get(name)?.timer !== timer) return;
                if (result.ok) {
                    this.reconnecting.delete(name);
                    log.info('自动重连成功', { server: name });
                    return;
                }
                const nextAttempts = attempts + 1;
                if (nextAttempts >= MCPClientManager.RECONNECT_MAX_ATTEMPTS) {
                    this.reconnecting.delete(name);
                    log.warn('自动重连达最大次数，放弃（可手动重连）', { server: name });
                    return;
                }
                attempt(nextAttempts);
            }, delay);
            this.reconnecting.set(name, { attempts, timer });
        };

        attempt(0);
    }

    /** 取消某 server 在途的自动重连（禁用/移除/手动重连时调用） */
    private cancelReconnect(name: string): void {
        const entry = this.reconnecting.get(name);
        if (entry) {
            clearTimeout(entry.timer);
            this.reconnecting.delete(name);
        }
    }

    /** 获取当前所有配置的独立快照（含内存中的，不暴露内部可变引用） */
    getConfigs(): MCPServerConfig[] {
        return structuredClone(this.configs);
    }

    getConfig(name: string): MCPServerConfig | undefined {
        return structuredClone(this.configs.find((config) => config.name === name));
    }

    /** 运行时添加一个 server 并连接（disabled 的 server 只注册不连接） */
    async addServer(config: MCPServerConfig): Promise<MCPConnectResult> {
        config = structuredClone(config);
        this.configs.push(config);
        return this.connectOne(config);
    }

    /** 运行时移除一个 server 并断开连接 */
    async removeServer(name: string): Promise<boolean> {
        this.configs = this.configs.filter((c) => c.name !== name);
        this.results = this.results.filter((r) => r.name !== name);
        await this.closeCurrentConnection(name);
        return true;
    }

    /** 先更新配置，再关闭旧连接并重连。HTTP 改名可沿用移除后追加的列表顺序。 */
    async updateServer(
        name: string,
        config: MCPServerConfig,
        { append = false }: { append?: boolean } = {}
    ): Promise<MCPConnectResult> {
        config = structuredClone(config);
        const idx = this.configs.findIndex((c) => c.name === name);
        if (idx >= 0 && !append) {
            this.configs[idx] = config;
        } else {
            if (idx >= 0) this.configs.splice(idx, 1);
            this.configs.push(config);
        }
        this.results = this.results.filter((r) => r.name !== name);
        const closing = this.closeCurrentConnection(name);
        if (closing && name !== config.name) {
            const targetClosing = this.closingConnections.get(config.name);
            this.trackClosing(
                config.name,
                targetClosing ? Promise.all([closing, targetClosing]).then(() => {}) : closing
            );
        }
        return this.connectOne(config);
    }

    /** 运行时禁用一个 server：断开连接但保留配置（原位置），保持列表顺序稳定 */
    async disableServer(name: string): Promise<void> {
        const idx = this.configs.findIndex((c) => c.name === name);
        if (idx >= 0) {
            this.configs[idx] = { ...this.configs[idx], disabled: true };
        }
        this.results = this.results.filter((r) => r.name !== name);
        this.results.push({ name, ok: false, error: 'Disabled' });
        await this.closeCurrentConnection(name);
    }

    /** 手动重连指定 server */
    async reconnectServer(name: string): Promise<MCPConnectResult> {
        const config = this.configs.find((c) => c.name === name);
        if (!config) {
            return { name, ok: false, error: `Server "${name}" not found in configs` };
        }
        if (config.disabled) return { name, ok: false, error: 'Disabled' };
        this.results = this.results.filter((r) => r.name !== name);
        this.closeCurrentConnection(name);
        return this.connectOne(config);
    }

    private closeCurrentConnection(name: string): Promise<void> | undefined {
        this.cancelReconnect(name);
        this.connectionAttempts.delete(name);
        const client = this.clients.get(name);
        this.clients.delete(name);
        this.stdioTransports.delete(name);
        if (!client) return this.closingConnections.get(name);

        // 先摘下旧连接使工具立即失效，同时让同名新进程等待旧进程释放独占资源。
        const closing = client.close().catch(() => {});
        this.trackClosing(name, closing);
        return closing;
    }

    private trackClosing(name: string, closing: Promise<void>): void {
        this.closingConnections.set(name, closing);
        void closing.then(() => {
            if (this.closingConnections.get(name) === closing) this.closingConnections.delete(name);
        });
    }

    /** 获取所有 server 的运行时状态 */
    async getAllStatus(): Promise<MCPServerStatus[]> {
        const statuses: MCPServerStatus[] = [];
        for (const config of [...this.configs]) {
            const client = this.clients.get(config.name);
            let toolCount = 0;
            if (client) {
                try {
                    const result = await client.listTools();
                    toolCount = result.tools.length;
                } catch {
                    // 忽略工具列表获取失败
                }
            }
            const result = this.results.find((r) => r.name === config.name);
            statuses.push({
                name: config.name,
                transport: config.transport,
                status: config.disabled
                    ? 'disconnected'
                    : client
                      ? 'connected'
                      : this.reconnecting.has(config.name)
                        ? 'reconnecting'
                        : result && !result.ok
                          ? 'failed'
                          : 'disconnected',
                error: result?.error,
                toolCount,
                disabled: !!config.disabled
            });
        }
        return statuses;
    }

    /** 连接单个 server 的内部方法 */
    private connectOne(config: MCPServerConfig) {
        const task = this.openClient(config);
        this.pending.add(task);
        const release = () => this.pending.delete(task);
        void task.then(release, release);
        return task;
    }
    private async openClient(config: MCPServerConfig): Promise<MCPConnectResult> {
        const { name } = config;
        const closing = this.closingConnections.get(name);
        const superseded = { name, ok: false, error: '连接已被后续操作替换' };
        if (!this.configs.includes(config)) return superseded;
        if (config.disabled) {
            this.results.push({ name, ok: false, error: 'Disabled' });
            await closing;
            return { name, ok: false, error: 'Disabled' };
        }
        const attempt = Symbol();
        this.connectionAttempts.set(name, attempt);
        let stdio: StdioClientTransport | undefined;
        try {
            if (closing) {
                await closing;
                if (this.connectionAttempts.get(name) !== attempt) return superseded;
            }
            const needsAuth = config.authType === 'oauth';
            const binding = needsAuth ? tokenStore.prepareCredentials(name) : undefined;
            if (binding) {
                await binding;
                if (this.connectionAttempts.get(name) !== attempt) return superseded;
            }
            const authProvider = needsAuth
                ? new MCPOAuthProvider(config.name, oauthCallbackUrl(), {
                      redirect_uris: [oauthCallbackUrl()],
                      client_name: `追寻 (${config.name})`,
                      grant_types: ['authorization_code', 'refresh_token'],
                      scope: config.oauth?.scope,
                      response_types: ['code']
                  })
                : undefined;

            let transport;
            if (config.transport === 'stdio') {
                const launch = resolveStdioLaunch(config.command!, config.args);
                const stdioEnv = buildStdioEnv(config.env);
                // 重连同样复用 Electron 内部 node；漏掉此变量会把脚本当 Electron 应用启动。
                if (launch.usesInternalNode) stdioEnv.ELECTRON_RUN_AS_NODE = '1';
                stdio = new StdioClientTransport({
                    command: launch.command,
                    args: launch.args,
                    env: stdioEnv
                });
                transport = stdio;
            } else if (config.transport === 'sse') {
                // 旧 SSE 通过 endpoint 事件协商 POST 地址，与 Streamable HTTP 握手不同，保留已有服务兼容。
                transport = new SSEClientTransport(new URL(config.url!), {
                    authProvider,
                    requestInit: config.headers ? { headers: config.headers } : undefined
                });
            } else {
                transport = new StreamableHTTPClientTransport(new URL(config.url!), {
                    requestInit: config.headers ? { headers: config.headers } : undefined,
                    authProvider
                });
            }

            // 握手超时必须同时关闭传输，晚到的客户端也不能进入已断开的连接池。
            let expired = false;
            let timer: ReturnType<typeof setTimeout>;
            const deadline = new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                    expired = true;
                    reject(Error('MCP 握手超时'));
                }, 30000);
            });
            this.openingTransports.add(transport);
            const opening = createMCPClient({
                transport,
                onUncaughtError: (error) =>
                    log.warn('MCP 客户端未捕获错误', {
                        server: config.name,
                        err: config.connectorId ? '应用连接异常' : error
                    })
            });
            void opening.then((client) => (expired ? client.close() : undefined)).catch(() => undefined);
            const client = (await Promise.race([opening, deadline])
                .finally(() => {
                    this.openingTransports.delete(transport);
                    clearTimeout(timer);
                })
                .catch(async (error) => {
                    if (expired) await transport.close();
                    throw error;
                })) as MCPClient;

            // 等待握手期间可能已删除、禁用或更新配置，旧连接不能重新进入工具列表。
            if (this.connectionAttempts.get(name) !== attempt) {
                await Promise.allSettled([
                    this.killProcessTreeOnWindows(stdio?.pid ?? undefined, name),
                    client.close()
                ]);
                return superseded;
            }
            if (stdio) this.stdioTransports.set(name, stdio);
            this.clients.set(name, client);
            this.results.push({ name: config.name, ok: true });
            log.info('已连接', { server: config.name });
            return { name: config.name, ok: true };
        } catch (error) {
            if (this.connectionAttempts.get(name) !== attempt) return superseded;
            // 百度网盘使用 URL query 携带令牌，传输层错误与堆栈可能包含该 URL。
            const message = config.connectorId
                ? '应用连接未完成，请检查授权或重试'
                : error instanceof Error
                  ? error.message
                  : String(error);
            this.results.push({ name: config.name, ok: false, error: message });
            log.error('连接失败', { server: config.name, error: message });
            if (!config.connectorId && error instanceof Error && error.stack) {
                log.debug('连接失败堆栈', { server: config.name, stack: error.stack });
            }
            return { name: config.name, ok: false, error: message };
        } finally {
            if (this.connectionAttempts.get(name) === attempt) this.connectionAttempts.delete(name);
        }
    }
}
