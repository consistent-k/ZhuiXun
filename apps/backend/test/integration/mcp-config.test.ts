import fs from 'node:fs/promises';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { paths } from '@/config/paths';
import { loadMCPConfig, mcpConfigToServerConfigs, saveMCPConfig } from '@/modules/mcp/config';

import { createTempData } from '../helpers/temp-data';

const logError = vi.hoisted(() => vi.fn());
vi.mock('@/platform/logging/index', () => ({
    createLogger: () => ({ error: logError, info: vi.fn(), warn: vi.fn() })
}));

describe('MCP config real-file round trips', () => {
    let temp: Awaited<ReturnType<typeof createTempData>>;
    let file: string;

    beforeEach(async () => {
        temp = await createTempData('mcp-config-');
        file = path.join(temp.root, '.mcp.json');
        vi.stubEnv('MCP_TEST_SECRET', 'fixture-secret-not-a-credential');
        vi.stubEnv('MCP_TEST_HOST', 'fixture.invalid');
        vi.stubEnv('MCP_TEST_MISSING', undefined);
    });

    afterEach(async () => {
        vi.unstubAllEnvs();
        await temp.cleanup();
    });

    it('resolves defaults, multiple occurrences, missing variables and converts named servers', async () => {
        await fs.writeFile(
            file,
            JSON.stringify({
                mcpServers: {
                    local: {
                        command: 'fixture-command',
                        args: ['${MCP_TEST_SECRET}/${MCP_TEST_SECRET}', '${MCP_TEST_MISSING}'],
                        env: {
                            TOKEN: 'Bearer ${MCP_TEST_SECRET}',
                            LITERAL: '$MCP_TEST_SECRET',
                            INVALID: '${not-valid}',
                            EMPTY: '${MCP_TEST_MISSING}'
                        }
                    },
                    remote: {
                        transport: 'streamableHttp',
                        url: 'https://${MCP_TEST_HOST}/mcp',
                        disabled: 1,
                        authType: 'oauth',
                        oauth: {
                            scope: 'read write',
                            clientId: 'fixture-id',
                            clientSecret: 'fixture-client-secret'
                        }
                    }
                }
            })
        );
        const loaded = await loadMCPConfig(file);
        expect(loaded.servers.local).toEqual({
            transport: 'stdio',
            command: 'fixture-command',
            args: ['fixture-secret-not-a-credential/fixture-secret-not-a-credential', ''],
            env: {
                TOKEN: 'Bearer fixture-secret-not-a-credential',
                LITERAL: '$MCP_TEST_SECRET',
                INVALID: '${not-valid}',
                EMPTY: ''
            },
            url: undefined,
            disabled: false,
            authType: 'none',
            oauth: undefined
        });
        expect(loaded.servers.remote).toMatchObject({
            url: 'https://fixture.invalid/mcp',
            disabled: true,
            authType: 'oauth',
            oauth: { scope: 'read write', clientId: 'fixture-id', clientSecret: 'fixture-client-secret' }
        });
        expect(mcpConfigToServerConfigs(loaded)).toEqual([
            { name: 'local', ...loaded.servers.local },
            { name: 'remote', ...loaded.servers.remote }
        ]);
    });

    it('preserves env aliases/composites, repeated placeholders, args and URL without leaking resolved secrets', async () => {
        const original = {
            mcpServers: {
                local: {
                    transport: 'stdio',
                    command: 'fixture-command',
                    args: ['--token=${MCP_TEST_SECRET}', '${MCP_TEST_MISSING}'],
                    env: {
                        ALIAS: '${MCP_TEST_SECRET}',
                        SECOND: '${MCP_TEST_SECRET}',
                        COMPOSITE: 'Bearer ${MCP_TEST_SECRET}:${MCP_TEST_HOST}',
                        MISSING: '${MCP_TEST_MISSING}'
                    }
                },
                remote: { transport: 'sse', url: 'https://${MCP_TEST_HOST}/${MCP_TEST_SECRET}' }
            }
        };
        await fs.writeFile(file, JSON.stringify(original));
        const loaded = await loadMCPConfig(file);
        await saveMCPConfig(file, loaded);
        const saved = await fs.readFile(file, 'utf8');
        expect(JSON.parse(saved)).toEqual(original);
        expect(saved).not.toContain('fixture-secret-not-a-credential');
        expect(saved.endsWith('\n')).toBe(true);
        expect(await loadMCPConfig(file)).toEqual(loaded);
    });

    it('persists intentional edits instead of restoring stale placeholders', async () => {
        await fs.writeFile(
            file,
            JSON.stringify({
                mcpServers: { local: { env: { SAME: '${MCP_TEST_SECRET}', EDIT: '${MCP_TEST_SECRET}' } } }
            })
        );
        await saveMCPConfig(file, {
            servers: {
                local: {
                    transport: 'stdio',
                    command: 'fixture-command',
                    env: { SAME: 'fixture-secret-not-a-credential', EDIT: 'user-edited', NEW: 'new-value' },
                    disabled: true
                },
                remote: {
                    transport: 'streamableHttp',
                    url: 'https://edited.invalid/mcp',
                    authType: 'oauth',
                    oauth: { scope: 'read', clientId: 'id', clientSecret: 'fixture-secret' }
                }
            }
        });
        expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
            mcpServers: {
                local: {
                    transport: 'stdio',
                    command: 'fixture-command',
                    env: { SAME: '${MCP_TEST_SECRET}', EDIT: 'user-edited', NEW: 'new-value' },
                    disabled: true
                },
                remote: {
                    transport: 'streamableHttp',
                    url: 'https://edited.invalid/mcp',
                    authType: 'oauth',
                    oauth: { scope: 'read', clientId: 'id', clientSecret: 'fixture-secret' }
                }
            }
        });
    });

    it('does not restore edited args/URL and omits empty optional OAuth fields', async () => {
        await fs.writeFile(
            file,
            JSON.stringify({
                mcpServers: {
                    local: { transport: 'stdio', args: ['${MCP_TEST_SECRET}'], env: { TOKEN: '${MCP_TEST_SECRET}' } },
                    remote: { transport: 'sse', url: 'https://${MCP_TEST_HOST}' }
                }
            })
        );
        const loaded = await loadMCPConfig(file);
        loaded.servers.local.args = ['user-edited'];
        loaded.servers.local.env = undefined;
        loaded.servers.remote.url = 'https://edited.invalid';
        loaded.servers.remote.oauth = {};
        await saveMCPConfig(file, loaded);
        expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({
            mcpServers: {
                local: { transport: 'stdio', args: ['user-edited'] },
                remote: { transport: 'sse', url: 'https://edited.invalid', oauth: {} }
            }
        });
    });

    it('only suppresses missing implicit default config errors', async () => {
        vi.stubEnv('MCP_CONFIG_PATH', undefined);
        const defaultPath = paths.mcpConfigPath();
        const read = vi.spyOn(fs, 'readFile');
        try {
            logError.mockClear();
            const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
            read.mockRejectedValueOnce(missing);
            expect(await loadMCPConfig(defaultPath)).toEqual({ servers: {} });
            expect(logError).not.toHaveBeenCalled();
            read.mockResolvedValueOnce('{invalid');
            await loadMCPConfig(defaultPath);
            expect(logError).toHaveBeenCalledTimes(1);
            vi.stubEnv('MCP_CONFIG_PATH', defaultPath);
            read.mockRejectedValueOnce(missing);
            await loadMCPConfig(defaultPath);
            expect(logError).toHaveBeenCalledTimes(2);
        } finally {
            read.mockRestore();
        }
    });

    it('returns empty for missing/malformed files and missing server sections', async () => {
        expect(await loadMCPConfig(file)).toEqual({ servers: {} });
        await fs.writeFile(file, '{invalid');
        expect(await loadMCPConfig(file)).toEqual({ servers: {} });
        await fs.writeFile(file, '{}');
        expect(await loadMCPConfig(file)).toEqual({ servers: {} });
        expect(mcpConfigToServerConfigs({ servers: {} })).toEqual([]);
    });

    it('creates missing files, preserves malformed files and propagates actual write errors', async () => {
        const cfg = { servers: { remote: { transport: 'sse' as const } } };
        await saveMCPConfig(file, cfg);
        expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ mcpServers: { remote: { transport: 'sse' } } });
        await fs.writeFile(file, '{broken');
        await expect(saveMCPConfig(file, { servers: {} })).rejects.toThrow('MCP 配置文件已变更');
        expect(await fs.readFile(file, 'utf8')).toBe('{broken');
        await expect(saveMCPConfig(temp.root, cfg)).rejects.toMatchObject({ code: 'EISDIR' });
    });

    it('refuses to overwrite the source when its file cannot be read', async () => {
        const original = JSON.stringify({ mcpServers: { local: { env: { TOKEN: '${MCP_TEST_SECRET}' } } } });
        await fs.writeFile(file, original);
        const loaded = await loadMCPConfig(file);
        const read = vi
            .spyOn(fs, 'readFile')
            .mockRejectedValueOnce(Object.assign(new Error('read denied'), { code: 'EACCES' }));
        try {
            await expect(saveMCPConfig(file, loaded)).rejects.toMatchObject({ code: 'EACCES' });
            expect(await fs.readFile(file, 'utf8')).toBe(original);
        } finally {
            read.mockRestore();
        }
    });

    it.each([null, 'null', '{malformed', '{}'])(
        'protects loaded values when their raw source is gone (%j)',
        async (replacement) => {
            await fs.writeFile(
                file,
                JSON.stringify({ mcpServers: { local: { env: { TOKEN: '${MCP_TEST_SECRET}' } } } })
            );
            const previous = await loadMCPConfig(file);
            if (replacement === null) await fs.rm(file);
            else await fs.writeFile(file, replacement);
            const edited = { servers: { local: { ...previous.servers.local, disabled: true } } };
            await expect(saveMCPConfig(file, edited, { previous })).rejects.toThrow('MCP 配置文件已变更');
            if (replacement === null) await expect(fs.stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
            else expect(await fs.readFile(file, 'utf8')).toBe(replacement);
        }
    );
});

describe('内置应用配置持久化', () => {
    it('重启后保留应用来源且凭证配置只允许属主访问', async () => {
        const temp = await createTempData('connector-config-');
        try {
            const file = path.join(temp.root, 'mcp.json');
            await saveMCPConfig(file, {
                servers: {
                    'app-baidu-netdisk': {
                        connectorId: 'baidu-netdisk',
                        transport: 'sse',
                        url: 'https://fixture.invalid?access_token=fixture-token'
                    }
                }
            });
            expect((await loadMCPConfig(file)).servers['app-baidu-netdisk'].connectorId).toBe('baidu-netdisk');
            expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
        } finally {
            await temp.cleanup();
        }
    });
});
