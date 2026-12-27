import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { describe, expect, it, vi } from 'vitest';

import defaultApp, { createApp } from '@/bootstrap/app';
import { paths } from '@/config/paths';
import { GoalService } from '@/modules/goal';
import { MCPClientManager, loadMCPConfig, mcpConfigToServerConfigs } from '@/modules/mcp';
import {
    createOAuthFlow,
    getPendingAuth,
    OAuthTokenStore,
    resolveOAuthState,
    setConfigResolver,
    tokenStore
} from '@/modules/mcp/oauth';
import { SkillRegistry } from '@/modules/skills';

import { createTempData } from '../helpers/temp-data';

// 组合根 fixture 也提供完整的目标服务契约；不 start，不订阅或投递真实轮次。
function createGoalService(): GoalService {
    return new GoalService({
        onIdle: () => () => {},
        onTurnEnd: () => () => {},
        isBusy: () => false,
        deliver: () => 'queued',
        emit: () => {}
    });
}

function mountMcp(mcp: MCPClientManager, mcpConfigPath: string) {
    const registry = new SkillRegistry(mcp, '/nonexistent-test-skills');
    return createApp(() => ({
        mcp,
        registry,
        mcpConfigPath,
        jobService: { dispose: async () => {} } as never,
        goalService: createGoalService(),
        runtime: { ready: true, mcp: 'ok', skills: 0, dangerSkipPermissions: false, startedAt: 'test' },
        automationScheduler: { start: async () => {}, dispose: async () => {}, requestReschedule: () => {} }
    }));
}

describe('HTTP composition root', () => {
    it('can serve health without initializing real services', async () => {
        const app = createApp(() => undefined);
        const response = await app.request('/health');
        expect(response.status).toBe(503);
        await expect(response.json()).resolves.toMatchObject({
            status: 'unavailable',
            ready: false,
            mcp: 'unknown'
        });
    });

    it('lazily resolves every service getter before and after initialization', async () => {
        const unavailable = createApp(() => undefined);
        for (const url of [
            '/api/debug/tools',
            '/api/skills',
            '/api/skillhub/search',
            '/api/mcp/servers',
            '/api/jobs',
            '/api/task-center',
            '/api/goal'
        ]) {
            const response = await unavailable.request(url);
            expect(response.status).toBe(503);
            expect(await response.json()).toMatchObject({ code: 503 });
        }
        const chat = await unavailable.request('/api/chat/stream', { method: 'POST' });
        expect(chat.status).toBe(503);
        expect(await chat.json()).toMatchObject({ code: 503 });

        const mcp = new MCPClientManager([]);
        const registry = new SkillRegistry(mcp, '/nonexistent-test-skills');
        const app = createApp(() => ({
            mcp,
            registry,
            mcpConfigPath: '/fake/mcp.json',
            jobService: { dispose: async () => {} } as never,
            goalService: createGoalService(),
            runtime: { ready: true, mcp: 'ok', skills: 0, dangerSkipPermissions: false, startedAt: 'test' },
            automationScheduler: { start: async () => {}, dispose: async () => {}, requestReschedule: () => {} }
        }));
        for (const url of ['/api/debug/tools', '/api/skills', '/api/mcp/servers']) {
            const response = await app.request(url);
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ code: 0 });
        }
        const health = await app.request('/health');
        expect(health.status).toBe(200);
        expect(await health.json()).toMatchObject({ status: 'ok' });
        const invalidChat = await app.request('/api/chat/stream', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}'
        });
        expect(invalidChat.status).toBe(400);
        expect(await invalidChat.json()).toMatchObject({ code: 400 });
        const missingMarket = await app.request('/api/skillhub/skills/bad%21');
        expect(missingMarket.status).toBe(400);
        expect(await missingMarket.json()).toMatchObject({ code: 400 });
        const defaultHealth = await defaultApp.request('/health');
        expect(defaultHealth.status).toBe(503);
        expect(await defaultHealth.json()).toMatchObject({ status: 'unavailable' });
    });

    it('returns the standard not-found envelope without a socket', async () => {
        const app = createApp(() => undefined);
        const response = await app.request('/missing');
        expect(response.status).toBe(404);
        await expect(response.json()).resolves.toEqual({ code: 404, message: 'Not found' });
    });

    it('commits concurrent custom MCP and connector mutations in one order', async () => {
        const temp = await createTempData('mcp-writes-');
        const file = path.join(temp.root, 'mcp.json');
        const mcp = new MCPClientManager([
            { name: 'app-linear', connectorId: 'linear', transport: 'sse', url: 'https://fixture.invalid' }
        ]);
        await fs.writeFile(
            file,
            JSON.stringify({
                mcpServers: {
                    'app-linear': { connectorId: 'linear', transport: 'sse', url: 'https://fixture.invalid' }
                }
            })
        );
        const app = mountMcp(mcp, file);
        const renameFile = fs.rename.bind(fs);
        let markFirstWrite!: () => void;
        let releaseFirstWrite!: () => void;
        const firstWrite = new Promise<void>((resolve) => {
            markFirstWrite = resolve;
        });
        const gate = new Promise<void>((resolve) => {
            releaseFirstWrite = resolve;
        });
        const rename = vi.spyOn(fs, 'rename').mockImplementationOnce(async (source, target) => {
            markFirstWrite();
            await gate;
            await renameFile(source, target);
        });
        const add = app.request('/api/mcp/servers', {
            method: 'POST',
            body: JSON.stringify({ name: 'local', transport: 'stdio', command: 'fixture', disabled: true })
        });
        try {
            let disable: Promise<Response> | Response | undefined;
            try {
                await firstWrite;
                disable = app.request('/api/connectors/linear/disable', { method: 'POST', body: '{}' });
                await setImmediate();
                expect(mcp.getConfigs().find((config) => config.name === 'app-linear')?.disabled).toBeFalsy();
            } finally {
                releaseFirstWrite();
                await Promise.all([add, disable]);
            }
            expect((await add).status).toBe(200);
            expect((await disable)?.status).toBe(200);
            expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({
                mcpServers: { local: { disabled: true }, 'app-linear': { disabled: true } }
            });
        } finally {
            rename.mockRestore();
            await temp.cleanup();
        }
    });

    it('leaves runtime and saved config unchanged after failed write and retries successfully', async () => {
        const temp = await createTempData('mcp-write-failure-');
        const file = path.join(temp.root, 'mcp.json');
        const mcp = new MCPClientManager([{ name: 'local', transport: 'stdio', command: 'fixture' }]);
        const app = mountMcp(mcp, file);
        const toggle = () => app.request('/api/mcp/servers/local/toggle', { method: 'PATCH' });
        const initial = JSON.stringify({ mcpServers: { local: { transport: 'stdio', command: 'fixture' } } });
        await fs.writeFile(file, initial);
        const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('fixture write failure'));
        try {
            expect((await toggle()).status).toBe(500);
            expect(await fs.readFile(file, 'utf8')).toBe(initial);
            expect(mcp.getConfigs()[0].disabled).toBeFalsy();
            expect((await toggle()).status).toBe(200);
            expect(mcp.getConfigs()[0].disabled).toBe(true);
            expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({
                mcpServers: { local: { disabled: true } }
            });
        } finally {
            rename.mockRestore();
            await temp.cleanup();
        }
    });

    it('preserves unchanged environment references when renaming MCP servers after a variable changes', async () => {
        const temp = await createTempData('mcp-rename-placeholder-');
        const file = path.join(temp.root, 'mcp.json');
        const local = {
            transport: 'stdio',
            command: 'fixture',
            disabled: true,
            args: ['--fixture=${MCP_RENAME_FIXTURE}'],
            env: { KEEP: '${MCP_RENAME_FIXTURE}', EDIT: '${MCP_RENAME_FIXTURE}' }
        };
        const remote = {
            transport: 'sse',
            disabled: true,
            url: 'https://fixture.invalid/${MCP_RENAME_FIXTURE}',
            headers: { 'X-Fixture': '${MCP_RENAME_FIXTURE}' }
        };
        vi.stubEnv('MCP_RENAME_FIXTURE', 'fixture-before');
        try {
            await fs.writeFile(file, JSON.stringify({ mcpServers: { local, remote } }));
            const loaded = await loadMCPConfig(file);
            const app = mountMcp(new MCPClientManager(mcpConfigToServerConfigs(loaded)), file);
            vi.stubEnv('MCP_RENAME_FIXTURE', 'fixture-after');

            const rename = (name: string, body: unknown) =>
                app.request('/api/mcp/servers/' + name, { method: 'PUT', body: JSON.stringify(body) });
            expect(
                (
                    await rename('local', {
                        ...loaded.servers.local,
                        name: 'renamed-local',
                        env: { ...loaded.servers.local.env, EDIT: 'literal-edit' }
                    })
                ).status
            ).toBe(200);
            expect(
                (
                    await rename('remote', {
                        ...loaded.servers.remote,
                        name: 'renamed-remote',
                        headers: { 'X-Fixture': '' }
                    })
                ).status
            ).toBe(200);

            const saved = await fs.readFile(file, 'utf8');
            expect(saved).not.toContain('fixture-before');
            expect(JSON.parse(saved)).toEqual({
                mcpServers: {
                    'renamed-local': { ...local, env: { ...local.env, EDIT: 'literal-edit' } },
                    'renamed-remote': remote
                }
            });
            expect((await loadMCPConfig(file)).servers).toMatchObject({
                'renamed-local': {
                    args: ['--fixture=fixture-after'],
                    env: { KEEP: 'fixture-after', EDIT: 'literal-edit' }
                },
                'renamed-remote': {
                    url: 'https://fixture.invalid/fixture-after',
                    headers: { 'X-Fixture': 'fixture-after' }
                }
            });
        } finally {
            vi.unstubAllEnvs();
            await temp.cleanup();
        }
    });

    it('lets another configuration commit while the first request waits for its connection result', async () => {
        const temp = await createTempData('mcp-connection-wait-');
        const file = path.join(temp.root, 'mcp.json');
        const mcp = new MCPClientManager([
            { name: 'app-linear', connectorId: 'linear', transport: 'sse', url: 'https://fixture.invalid' }
        ]);
        await fs.writeFile(
            file,
            JSON.stringify({
                mcpServers: {
                    'app-linear': { connectorId: 'linear', transport: 'sse', url: 'https://fixture.invalid' }
                }
            })
        );
        const app = mountMcp(mcp, file);
        let markConnected!: () => void;
        let releaseResult!: () => void;
        const connecting = new Promise<void>((resolve) => {
            markConnected = resolve;
        });
        const gate = new Promise<void>((resolve) => {
            releaseResult = resolve;
        });
        const addServer = mcp.addServer.bind(mcp);
        const addSpy = vi.spyOn(mcp, 'addServer').mockImplementationOnce(async (config) => {
            const result = await addServer(config);
            markConnected();
            await gate;
            return result;
        });
        const add = app.request('/api/mcp/servers', {
            method: 'POST',
            body: JSON.stringify({ name: 'local', transport: 'stdio', command: 'fixture', disabled: true })
        });
        let disable: Promise<Response> | Response | undefined;
        try {
            await connecting;
            disable = app.request('/api/connectors/linear/disable', { method: 'POST', body: '{}' });
            await vi.waitFor(() => {
                expect(mcp.getConfigs().find((config) => config.name === 'app-linear')?.disabled).toBe(true);
            });
        } finally {
            releaseResult();
            await Promise.all([add, disable]);
            addSpy.mockRestore();
            await temp.cleanup();
        }
        expect((await add).status).toBe(200);
        expect((await disable)?.status).toBe(200);
    });

    it.each(['replace', 'rename'])('retires OAuth ownership after a committed HTTP %s', async (action) => {
        const temp = await createTempData('mcp-oauth-edit-');
        const file = path.join(temp.root, 'mcp.json');
        const name = 'oauth-fixture-' + action;
        const config = {
            name,
            transport: 'sse' as const,
            url: 'https://fixture.invalid',
            authType: 'oauth' as const,
            disabled: true
        };
        const { name: _name, ...saved } = config;
        const mcp = new MCPClientManager([config]);
        const app = mountMcp(mcp, file);
        const redirect = 'http://localhost/callback';
        const fixtureTokens = { access_token: 'fixture-access', token_type: 'Bearer' };
        let complete!: () => void;
        const flow = createOAuthFlow({
            sdk: {
                discoverOAuthServerInfo: async () => ({ authorizationServerUrl: 'https://auth.invalid' }),
                startAuthorization: async (_url, { state }) => ({
                    authorizationUrl: new URL(`https://auth.invalid/authorize?state=${state}`),
                    codeVerifier: 'fixture-verifier'
                }),
                exchangeAuthorization: () =>
                    new Promise((resolve) => {
                        complete = () => resolve(fixtureTokens);
                    })
            }
        });
        try {
            await fs.writeFile(file, JSON.stringify({ mcpServers: { [name]: saved } }));
            const started = await flow.startOAuthFlow(name, config.url, redirect, { redirect_uris: [redirect] });
            expect(resolveOAuthState(new URL(started.authorizationUrl!).searchParams.get('state')!)).toBe(name);
            const exchanged = flow.completeOAuthFlow(name, 'fixture-code');
            const rejection = expect(exchanged).rejects.toThrow('授权已失效');
            const update = (body: typeof config) =>
                app.request('/api/mcp/servers/' + name, {
                    method: 'PUT',
                    body: JSON.stringify(body)
                });
            try {
                const ordinaryEdit = { ...config, headers: { 'X-Fixture': '1' } };
                expect((await update(ordinaryEdit)).status).toBe(200);
                expect(getPendingAuth(name)?.authorizationUrl).toBe(started.authorizationUrl);
                const next =
                    action === 'rename'
                        ? { ...config, name: name + '-new' }
                        : { ...config, url: 'https://replacement.invalid' };
                await tokenStore.flush();
                const failedWrite = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('fixture disk error'));
                try {
                    expect((await update(next)).status).toBe(500);
                    expect(getPendingAuth(name)?.authorizationUrl).toBe(started.authorizationUrl);
                } finally {
                    failedWrite.mockRestore();
                }
                expect((await update(next)).status).toBe(200);
                expect(getPendingAuth(name)).toBeUndefined();
            } finally {
                complete();
                await rejection;
            }
            expect(tokenStore.getTokens(name)).toBeUndefined();
        } finally {
            flow.clearOAuthAuthorization(name);
            await tokenStore.flush();
            await temp.cleanup();
        }
    });

    it('reports an OAuth revocation write failure and permits a durable retry', async () => {
        const temp = await createTempData('mcp-oauth-revoke-');
        const credentialFile = paths.mcpOAuthFile();
        const name = 'oauth-fixture-revoke';
        const app = mountMcp(new MCPClientManager([]), path.join(temp.root, 'mcp.json'));
        const revoke = () => app.request('/api/mcp/servers/' + name + '/auth/revoke', { method: 'POST' });
        try {
            tokenStore.setTokens(name, { access_token: 'fixture-before-revoke', token_type: 'Bearer' });
            await tokenStore.flush();
            const failedWrite = vi
                .spyOn(fs, 'rename')
                .mockRejectedValueOnce(new Error('fixture credential write error'));
            try {
                expect((await revoke()).status).toBe(500);
                expect(tokenStore.getTokens(name)).toBeUndefined();
                expect(new OAuthTokenStore(credentialFile).getTokens(name)?.access_token).toBe('fixture-before-revoke');
            } finally {
                await tokenStore.flush();
                failedWrite.mockRestore();
            }

            const response = await revoke();
            expect(response.status).toBe(200);
            expect(await response.json()).toMatchObject({ data: { revoked: true } });
            expect(new OAuthTokenStore(credentialFile).getTokens(name)).toBeUndefined();
        } finally {
            createOAuthFlow().clearOAuthAuthorization(name);
            await tokenStore.flush();
            await temp.cleanup();
        }
    });

    it('ignores old credentials after reload when the new OAuth configuration was saved but cleanup failed', async () => {
        const temp = await createTempData('mcp-oauth-reload-');
        const file = path.join(temp.root, 'mcp.json');
        const credentialFile = paths.mcpOAuthFile();
        const name = 'oauth-fixture-reload';
        const original = {
            transport: 'sse' as const,
            url: 'https://fixture.invalid',
            authType: 'oauth' as const,
            disabled: true
        };
        const mcp = new MCPClientManager([{ name, ...original }]);
        const app = mountMcp(mcp, file);
        setConfigResolver((serverName) => mcp.getConfig(serverName));
        try {
            await fs.writeFile(file, JSON.stringify({ mcpServers: { [name]: original } }));
            tokenStore.setTokens(name, { access_token: 'fixture-old', token_type: 'Bearer' });
            await tokenStore.flush();

            const realRename = fs.rename.bind(fs);
            const rename = vi.spyOn(fs, 'rename').mockImplementation(async (source, target) => {
                if (target === credentialFile) throw new Error('fixture credential cleanup failure');
                await realRename(source, target);
            });
            try {
                const response = await app.request('/api/mcp/servers/' + name, {
                    method: 'PUT',
                    body: JSON.stringify({ name, ...original, url: 'https://replacement.invalid' })
                });
                expect(response.status).toBe(200);
                await tokenStore.flush();
            } finally {
                rename.mockRestore();
            }

            const reloadedConfig = await loadMCPConfig(file);
            expect(reloadedConfig.servers[name].oauthCredentialId).toEqual(expect.any(String));
            expect(JSON.parse(await fs.readFile(credentialFile, 'utf8'))[name].tokens.access_token).toBe('fixture-old');
            const reloadedServers = mcpConfigToServerConfigs(reloadedConfig);
            const resolveConfig = (serverName: string) => reloadedServers.find((config) => config.name === serverName);
            const reloadedCredentials = new OAuthTokenStore(credentialFile, resolveConfig);
            expect(reloadedCredentials.getTokens(name)).toBeUndefined();

            reloadedCredentials.setTokens(name, { access_token: 'fixture-new', token_type: 'Bearer' });
            await reloadedCredentials.flush();
            const reloadedAgain = new OAuthTokenStore(credentialFile, resolveConfig);
            expect(reloadedAgain.getTokens(name)?.access_token).toBe('fixture-new');
        } finally {
            createOAuthFlow().clearOAuthAuthorization(name);
            await tokenStore.flush();
            setConfigResolver(() => undefined);
            await temp.cleanup();
        }
    });
});
it('无 Origin 时也拒绝外部 Host，项目请求过大时返回 413', async () => {
    const app = createApp(() => undefined);
    expect((await app.request('/api/projects', { headers: { host: 'evil.invalid' } })).status).toBe(403);
    expect((await app.request('/api/projects', { method: 'POST', body: 'x'.repeat(5 * 1024 * 1024) })).status).toBe(
        413
    );
});
