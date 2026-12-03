import { SerialQueue } from '@/config/atomic-json';

import type { MCPConfigFile, MCPConfigSaveContext } from './config';
import type { MCPClientManager, MCPConnectResult, MCPServerConfig } from './manager';
import { oauthIdentityFingerprint } from './oauth-identity';

type Manager = Pick<MCPClientManager, 'getConfigs' | 'addServer' | 'updateServer' | 'removeServer' | 'disableServer'>;

interface EditResponse<T> {
    response: T | Promise<T>;
}

interface ConfigEdit<T> {
    readonly configs: readonly MCPServerConfig[];
    put(
        config: MCPServerConfig,
        previousName: string | undefined,
        respond: (result: MCPConnectResult) => T | Promise<T>
    ): Promise<EditResponse<T>>;
    remove(name: string, respond: () => T | Promise<T>): Promise<EditResponse<T>>;
    disable(name: string, respond: () => T | Promise<T>): Promise<EditResponse<T>>;
}

/** 两组管理 API 共用读改写顺序；保存成功后才启动或关闭连接。 */
export class MCPConfigEditor {
    private readonly writes = new SerialQueue();

    constructor(
        private readonly save: (
            manager: Manager,
            config: MCPConfigFile,
            context: MCPConfigSaveContext
        ) => Promise<void>,
        private readonly clearOAuth: (name: string) => void
    ) {}

    async run<T>(
        manager: Manager,
        edit: (config: ConfigEdit<T>) => EditResponse<T> | Promise<EditResponse<T>>
    ): Promise<T> {
        // response 装在对象里，让排队操作只等配置发布，远程握手和 HTTP 状态查询由调用方等待。
        const { response } = await this.writes.run(async () => {
            const configs = manager.getConfigs();
            const toFile = (entries: MCPServerConfig[]): MCPConfigFile => ({
                servers: Object.fromEntries(entries.map(({ name, ...config }) => [name, config]))
            });
            const save = (next: MCPServerConfig[], rename?: MCPConfigSaveContext['rename']) =>
                this.save(manager, toFile(next), { previous: toFile(configs), rename });

            return edit({
                configs,
                put: async (config, previousName, respond) => {
                    const previous = configs.find((current) => current.name === previousName);
                    const identityChanged = oauthIdentityFingerprint(previous) !== oauthIdentityFingerprint(config);
                    const credentialId = identityChanged ? crypto.randomUUID() : previous?.oauthCredentialId;
                    const next = credentialId ? { ...config, oauthCredentialId: credentialId } : config;
                    await save(
                        previousName === config.name
                            ? configs.map((current) => (current.name === previousName ? next : current))
                            : [...configs.filter((current) => current.name !== previousName), next],
                        previousName !== undefined && previousName !== config.name
                            ? { from: previousName, to: config.name }
                            : undefined
                    );
                    if (previous && identityChanged) {
                        this.clearOAuth(previous.name);
                        if (previous.name !== config.name && config.authType === 'oauth') this.clearOAuth(config.name);
                    }
                    const connection =
                        previousName === undefined
                            ? manager.addServer(next)
                            : previousName === config.name
                              ? manager.updateServer(previousName, next)
                              : manager.updateServer(previousName, next, { append: true });
                    return { response: connection.then(respond) };
                },
                remove: async (name, respond) => {
                    await save(configs.filter((current) => current.name !== name));
                    this.clearOAuth(name);
                    const closing = manager.removeServer(name);
                    return { response: Promise.all([closing, respond()]).then(([, reply]) => reply) };
                },
                disable: async (name, respond) => {
                    await save(
                        configs.map((current) => (current.name === name ? { ...current, disabled: true } : current))
                    );
                    return { response: manager.disableServer(name).then(respond) };
                }
            });
        });
        return response;
    }
}
