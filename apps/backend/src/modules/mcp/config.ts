import fs from 'node:fs/promises';

import { readJson, writeFileAtomic } from '@/config/atomic-json';
import { isDefaultMcpConfigPath } from '@/config/paths';
import { createLogger } from '@/platform/logging/index';

import type { MCPServerConfig } from './manager';

const log = createLogger('MCPConfig');

export interface MCPConfigFile {
    servers: Record<string, Omit<MCPServerConfig, 'name'>>;
}

export interface MCPConfigSaveContext {
    previous: MCPConfigFile;
    rename?: { from: string; to: string };
}

/** .mcp.json 落盘形态里单个 server 的宽松结构（JSON 反序列化而来，字段均可选） */
interface RawServerConfig {
    connectorId?: string;
    oauthCredentialId?: string;
    headers?: Record<string, string>;
    transport?: MCPServerConfig['transport'];
    command?: string;
    args?: string[];
    env?: Record<string, string>;
    url?: string;
    disabled?: boolean;
    authType?: MCPServerConfig['authType'];
    oauth?: { scope?: string; clientId?: string; clientSecret?: string };
}

const ENV_PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

// 判定「值里是否含占位符」用的无状态正则。绝不能复用带 /g 的 ENV_PLACEHOLDER 做 .test()：
// 带 /g 的正则 .test() 有状态（推进 lastIndex），在循环里复用会从上次匹配位置继续，
// 对本应是占位符的值误判为 false，导致真实密钥被明文写回 .mcp.json。
const ENV_PLACEHOLDER_PRESENT = /\$\{[A-Za-z_][A-Za-z0-9_]*\}/;

/**
 * 把配置里的 ${VAR} 占位符替换为 process.env 中的真实值。
 * 这样 .mcp.json 里可以只写占位符，密钥通过环境变量注入，不落盘、不进 git。
 */
function resolvePlaceholders(value: string, serverName: string, key: string): string {
    return value.replace(ENV_PLACEHOLDER, (match, varName: string) => {
        const resolved = process.env[varName];
        if (resolved === undefined) {
            log.warn('占位符未解析', { placeholder: match, server: serverName, key, envVar: varName });
            return '';
        }
        return resolved;
    });
}

function resolveEnvRecord(
    env: Record<string, string> | undefined,
    serverName: string
): Record<string, string> | undefined {
    if (!env) return env;
    const resolved: Record<string, string> = {};
    for (const [key, value] of Object.entries(env)) {
        resolved[key] = resolvePlaceholders(value, serverName, key);
    }
    return resolved;
}

export async function loadMCPConfig(configPath: string): Promise<MCPConfigFile> {
    try {
        const content = await fs.readFile(configPath, 'utf-8');
        const raw = JSON.parse(content) as { mcpServers?: Record<string, RawServerConfig> };
        const servers: Record<string, Omit<MCPServerConfig, 'name'>> = {};

        for (const [name, config] of Object.entries(raw.mcpServers ?? {})) {
            servers[name] = {
                connectorId: config.connectorId,
                ...(config.oauthCredentialId ? { oauthCredentialId: config.oauthCredentialId } : {}),
                headers: resolveEnvRecord(config.headers, name),
                transport: config.transport || 'stdio',
                command: config.command,
                args: config.args?.map((arg: string) => resolvePlaceholders(arg, name, 'args')),
                env: resolveEnvRecord(config.env, name),
                url: config.url ? resolvePlaceholders(config.url, name, 'url') : undefined,
                disabled: !!config.disabled,
                authType: config.authType || 'none',
                oauth: config.oauth
                    ? {
                          scope: config.oauth.scope,
                          clientId: config.oauth.clientId,
                          clientSecret: config.oauth.clientSecret
                      }
                    : undefined
            };
        }

        log.info('已加载配置', { count: Object.keys(servers).length, configPath });
        return { servers };
    } catch (error) {
        // 首次启动尚未创建可选配置，仅忽略默认文件缺失，显式路径和解析错误仍需排查。
        if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT' || !isDefaultMcpConfigPath(configPath)) {
            log.error('加载配置失败', { configPath, err: error });
        }
        return { servers: {} };
    }
}

export function mcpConfigToServerConfigs(config: MCPConfigFile): MCPServerConfig[] {
    return Object.entries(config.servers).map(([name, cfg]) => ({
        name,
        ...cfg
    }));
}

/**
 * 将内存中的配置持久化到 .mcp.json。
 * 已加载的值与编辑前快照比较，改名时使用旧名称的占位符来源。
 */
export async function saveMCPConfig(
    configPath: string,
    config: MCPConfigFile,
    context?: MCPConfigSaveContext
): Promise<void> {
    // 读取权限等 I/O 错误必须终止提交，否则运行态解析后的凭据会失去原占位符。
    const existingRaw = await readJson<{ mcpServers?: Record<string, RawServerConfig> } | null>(
        configPath,
        {},
        { onParseError: 'throw' }
    ).catch((error) => {
        if (error instanceof SyntaxError) throw Error('MCP 配置文件已变更，JSON 损坏', { cause: error });
        throw error;
    });
    if (
        !existingRaw ||
        typeof existingRaw !== 'object' ||
        Array.isArray(existingRaw) ||
        ('mcpServers' in existingRaw &&
            (!existingRaw.mcpServers ||
                typeof existingRaw.mcpServers !== 'object' ||
                Array.isArray(existingRaw.mcpServers)))
    )
        throw Error('MCP 配置文件已变更，结构损坏');

    const servers: Record<string, unknown> = {};
    for (const [name, cfg] of Object.entries(config.servers)) {
        const originalName = context?.rename?.to === name ? context.rename.from : name;
        const existing = existingRaw?.mcpServers?.[originalName];
        const previous = context?.previous.servers[originalName];
        if (existingRaw === null || (previous && !existing)) {
            throw new Error('MCP 配置文件已变更，请检查文件后重新加载配置');
        }
        const restore = (value: string, original: unknown, previousValue: string | undefined, key: string) => {
            if (typeof original !== 'string' || !ENV_PLACEHOLDER_PRESENT.test(original)) return value;
            // 保存时环境变量可能已变化；已加载字段使用提交前的运行态值确定是否被修改。
            const unchanged = previous
                ? value === previousValue
                : value === resolvePlaceholders(original, originalName, key);
            return unchanged ? original : value;
        };
        const serverEntry: Record<string, unknown> = {
            transport: cfg.transport,
            connectorId: cfg.connectorId,
            oauthCredentialId: cfg.oauthCredentialId
        };

        if (cfg.headers) {
            serverEntry.headers = Object.fromEntries(
                Object.entries(cfg.headers).map(([key, value]) => [
                    key,
                    restore(value, existing?.headers?.[key], previous?.headers?.[key], key)
                ])
            );
        }
        if (cfg.authType && cfg.authType !== 'none') {
            serverEntry.authType = cfg.authType;
        }
        if (cfg.oauth) {
            const oauth: Record<string, unknown> = {};
            if (cfg.oauth.scope) oauth.scope = cfg.oauth.scope;
            if (cfg.oauth.clientId) oauth.clientId = cfg.oauth.clientId;
            if (cfg.oauth.clientSecret) {
                oauth.clientSecret = cfg.oauth.clientSecret;
            }
            serverEntry.oauth = oauth;
        }

        if (cfg.disabled) {
            serverEntry.disabled = true;
        }

        if (cfg.transport === 'stdio') {
            serverEntry.command = cfg.command;
            serverEntry.args = cfg.args?.map((value, index) =>
                restore(value, existing?.args?.[index], previous?.args?.[index], 'args')
            );
            if (cfg.env) {
                const resolvedEnv: Record<string, string> = {};
                for (const [key, value] of Object.entries(cfg.env)) {
                    resolvedEnv[key] = restore(value, existing?.env?.[key], previous?.env?.[key], key);
                }
                serverEntry.env = resolvedEnv;
            }
        } else if (cfg.transport === 'sse' || cfg.transport === 'streamableHttp') {
            serverEntry.url = cfg.url === undefined ? undefined : restore(cfg.url, existing?.url, previous?.url, 'url');
        }

        servers[name] = serverEntry;
    }

    const output = { mcpServers: servers };
    await writeFileAtomic(configPath, JSON.stringify(output, null, 2) + '\n', { mode: 0o600 });
    log.info('已保存配置', { count: Object.keys(servers).length, configPath });
}
