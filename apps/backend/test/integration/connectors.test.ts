import fs from 'node:fs/promises';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    CliConnectorService,
    connectorDefinitions,
    createConnectorConfig,
    disposeCliConnectors,
    getCliConnectorService,
    validateConnectorValues
} from '@/modules/connectors';
import type { CommandRunner } from '@/modules/connectors/command';
import { createCliConnectorTools } from '@/modules/connectors/tools';

import { createTempData } from '../helpers/temp-data';

const definition = connectorDefinitions.find((item) => item.cli)!;
const id = definition.app.id;

describe('声明式连接器与 CLI 生命周期', () => {
    let temp: Awaited<ReturnType<typeof createTempData>>;
    let service: CliConnectorService;
    let installed: () => Promise<void>;
    let loggedIn: boolean;
    let run: ReturnType<typeof vi.fn<CommandRunner>>;
    beforeEach(async () => {
        temp = await createTempData('connectors-');
        loggedIn = false;
        installed = async () => {
            const dir = path.join(temp.root, 'runtime', id, 'node_modules', definition.cli!.package.name);
            await fs.mkdir(path.join(dir, 'scripts'), { recursive: true });
            await fs.writeFile(path.join(dir, 'scripts/tmeet.js'), '// offline fixture');
            await fs.writeFile(
                path.join(dir, 'package.json'),
                JSON.stringify({ version: definition.cli!.package.version, bin: { tmeet: 'scripts/tmeet.js' } })
            );
        };
        run = vi.fn(async (command, args) => {
            if (command === 'npm') await installed();
            if (args.includes('login')) loggedIn = true;
            if (args.includes('logout')) loggedIn = false;
            return {
                code: 0,
                stdout: args.includes('status')
                    ? loggedIn
                        ? 'Logged in as fixture'
                        : 'Not logged in'
                    : 'fixture result',
                stderr: ''
            };
        });
        service = new CliConnectorService(temp.root, connectorDefinitions, run);
    });
    afterEach(async () => {
        await service.dispose();
        await temp.cleanup();
    });

    it('从字段声明生成 Header，不把令牌放进 URL，接受官方回调地址', () => {
        const config = createConnectorConfig('baidu-netdisk', {
            token: 'https://openapi.baidu.com/oauth/2.0/login_success#access_token=fixture-token&expires_in=1'
        });
        expect(config.url).toBe('https://mcp-pan.baidu.com/sse');
        expect(config.headers).toEqual({ Authorization: 'Bearer fixture-token' });
        expect(() =>
            createConnectorConfig('baidu-netdisk', {
                token: 'https://untrusted.invalid/oauth/2.0/login_success#access_token=x'
            })
        ).toThrow();
        expect(() => createConnectorConfig('baidu-netdisk', { token: 'abc\r\nHeader: bad' })).toThrow();
        const app = {
            ...definition.app,
            fields: [
                { key: 'workspace', label: '工作区', type: 'text' as const, required: true },
                { key: 'apiKey', label: '密钥', type: 'password' as const, required: true }
            ]
        };
        expect(validateConnectorValues(app, { workspace: ' team ', apiKey: 'fixture-key', ignored: 'x' })).toEqual({
            workspace: 'team',
            apiKey: 'fixture-key'
        });
        expect(() => validateConnectorValues(app, { workspace: 'team' })).toThrow('密钥');
    });

    it('waits for queued snapshots on dispose and persists the later snapshot after an earlier failure', async () => {
        const otherId = id + '-other';
        const other = { ...definition, app: { ...definition.app, id: otherId } };
        service = new CliConnectorService(temp.root, [...connectorDefinitions, other], run);
        let markWriting!: (file: string | Buffer | URL) => void;
        let release!: () => void;
        const writing = new Promise<string | Buffer | URL>((resolve) => {
            markWriting = resolve;
        });
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const writeError = new Error('fixture first write failure');
        const rename = vi.spyOn(fs, 'rename').mockImplementationOnce(async (source) => {
            markWriting(source);
            await gate;
            throw writeError;
        });
        const failed = expect(service.setEnabled(id, false)).rejects.toBe(writeError);
        try {
            const firstSnapshot = await writing;
            const enabled = service.setEnabled(otherId, true);
            await setImmediate();
            expect(service.view(otherId).enabled).toBe(false);
            expect(JSON.parse(await fs.readFile(firstSnapshot, 'utf8'))[id].enabled).toBe(false);
            const finished = vi.fn();
            const disposed = service.dispose().then(finished);
            await setImmediate();
            expect(finished).not.toHaveBeenCalled();
            release();
            await disposed;
            expect(JSON.parse(await fs.readFile(path.join(temp.root, 'cli-state.json'), 'utf8'))).toEqual({
                [otherId]: { enabled: true, configured: false }
            });
            await enabled;
        } finally {
            release();
            await failed;
            rename.mockRestore();
        }
    });

    it('keeps a failed enablement change out of memory and other connectors’ commits', async () => {
        const otherId = id + '-other';
        service = new CliConnectorService(
            temp.root,
            [...connectorDefinitions, { ...definition, app: { ...definition.app, id: otherId } }],
            run
        );
        await service.setEnabled(id, true);
        const stateFile = path.join(temp.root, 'cli-state.json');
        const writeError = new Error('fixture disable write failure');
        const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(writeError);
        try {
            await expect(service.setEnabled(id, false)).rejects.toBe(writeError);
            expect(service.view(id).enabled).toBe(true);
            await service.setEnabled(otherId, true);
            expect(JSON.parse(await fs.readFile(stateFile, 'utf8'))[id].enabled).toBe(true);
            await service.setEnabled(id, false);
            expect(JSON.parse(await fs.readFile(stateFile, 'utf8'))[id].enabled).toBe(false);
        } finally {
            rename.mockRestore();
        }
    });

    it('retries persistence of a newly observed login after a status refresh write fails', async () => {
        await installed();
        await service.setEnabled(id, true);
        loggedIn = true;
        const writeError = new Error('fixture status write failure');
        const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(writeError);
        try {
            await expect(service.refresh(id)).rejects.toBe(writeError);
            expect(service.view(id).configured).toBe(false);
            expect(await service.refresh(id)).toMatchObject({ configured: true });
            const stateFile = path.join(temp.root, 'cli-state.json');
            expect(JSON.parse(await fs.readFile(stateFile, 'utf8'))[id].configured).toBe(true);
        } finally {
            rename.mockRestore();
        }
    });

    it('retries local cleanup after a successful logout without repeating the CLI command', async () => {
        await installed();
        loggedIn = true;
        await service.setEnabled(id, true);
        const stateFile = path.join(temp.root, 'cli-state.json');
        const writeError = new Error('fixture disconnect write failure');
        const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(writeError);
        try {
            await expect(service.disconnect(id)).rejects.toBe(writeError);
            expect(await service.refresh(id)).toMatchObject({
                enabled: false,
                configured: false,
                cleanupPending: true,
                toolCount: 0
            });
            expect(JSON.parse(await fs.readFile(stateFile, 'utf8'))[id].configured).toBe(true);
            await expect(service.execute(id, ['meeting', 'list'])).rejects.toThrow('停用');
            expect((await service.disconnect(id)).cleanupPending).toBeUndefined();
            expect(run.mock.calls.filter(([, args]) => args.includes('logout'))).toHaveLength(1);
            expect(JSON.parse(await fs.readFile(stateFile, 'utf8'))[id]).toBeUndefined();
        } finally {
            rename.mockRestore();
        }
    });

    it('runs official logout on retry if the CLI was missing during the failed cleanup', async () => {
        await installed();
        loggedIn = true;
        await service.setEnabled(id, true);
        const manifest = path.join(
            temp.root,
            'runtime',
            id,
            'node_modules',
            definition.cli!.package.name,
            'package.json'
        );
        await fs.rename(manifest, manifest + '.bak');
        const writeError = new Error('fixture missing CLI cleanup failure');
        const rename = vi.spyOn(fs, 'rename').mockRejectedValueOnce(writeError);
        try {
            await expect(service.disconnect(id)).rejects.toBe(writeError);
            expect(run.mock.calls.filter(([, args]) => args.includes('logout'))).toHaveLength(0);
        } finally {
            rename.mockRestore();
            await fs.rename(manifest + '.bak', manifest);
        }
        await service.disconnect(id);
        expect(run.mock.calls.filter(([, args]) => args.includes('logout'))).toHaveLength(1);
        expect(loggedIn).toBe(false);
    });

    it('cancels standalone status checks on dispose and discards their late result', async () => {
        await installed();
        await service.setEnabled(id, true);
        let statusSignal: AbortSignal | undefined;
        let finishCheck!: () => void;
        run.mockImplementationOnce((_command, _args, options) => {
            statusSignal = options?.signal;
            return new Promise((resolve) => {
                finishCheck = () => resolve({ code: 0, stdout: 'Logged in as fixture', stderr: '' });
            });
        });
        const before = await fs.readFile(path.join(temp.root, 'cli-state.json'), 'utf8');
        const refresh = service.refresh(id);
        try {
            const disposed = vi.fn();
            const closing = service.dispose().then(disposed);
            await setImmediate();
            expect(statusSignal?.aborted).toBe(true);
            expect(disposed).not.toHaveBeenCalled();
            finishCheck();
            await closing;
            expect((await refresh).configured).toBe(false);
            expect(await fs.readFile(path.join(temp.root, 'cli-state.json'), 'utf8')).toBe(before);
            const calls = run.mock.calls.length;
            await service.refresh(id);
            expect(run).toHaveBeenCalledTimes(calls);
            await expect(service.setEnabled(id, true)).rejects.toThrow('已关闭');
        } finally {
            finishCheck();
            await refresh;
        }
    });

    it.each(['disable', 'disconnect'])('still permits %s after an overlapping status check fails', async (action) => {
        await installed();
        await service.setEnabled(id, true);
        let rejectCheck!: (error: Error) => void;
        run.mockImplementationOnce(
            () =>
                new Promise((_resolve, reject) => {
                    rejectCheck = reject;
                })
        );
        const refresh = service.refresh(id).catch(() => undefined);
        try {
            const changing = action === 'disable' ? service.setEnabled(id, false) : service.disconnect(id);
            rejectCheck(new Error('fixture status failure'));
            await expect(changing).resolves.toMatchObject({ enabled: false, configured: false });
        } finally {
            rejectCheck(new Error('fixture cleanup'));
            await refresh;
        }
    });

    it('cancels active tool execution and waits for the child result during dispose', async () => {
        await installed();
        loggedIn = true;
        await service.setEnabled(id, true);
        let markRunning!: (signal: AbortSignal) => void;
        let finish!: () => void;
        const running = new Promise<AbortSignal>((resolve) => {
            markRunning = resolve;
        });
        run.mockImplementationOnce(async () => ({ code: 0, stdout: 'Logged in as fixture', stderr: '' }));
        run.mockImplementationOnce((_command, _args, options) => {
            markRunning(options!.signal!);
            return new Promise((resolve) => {
                finish = () => resolve({ code: 0, stdout: 'fixture result', stderr: '' });
            });
        });
        const result = expect(service.execute(id, ['meeting', 'list'])).rejects.toThrow('已关闭');
        try {
            const signal = await running;
            const disposed = vi.fn();
            const closing = service.dispose();
            expect(service.dispose()).toBe(closing);
            void closing.then(disposed);
            await setImmediate();
            expect(signal.aborted).toBe(true);
            expect(disposed).not.toHaveBeenCalled();
            finish();
            await closing;
            await result;
        } finally {
            finish?.();
        }
    });

    it('reserves the connector while logout is running and keeps other connectors independent', async () => {
        await installed();
        loggedIn = true;
        const otherId = id + '-other';
        const other = { ...definition, app: { ...definition.app, id: otherId } };
        service = new CliConnectorService(temp.root, [...connectorDefinitions, other], run);
        await service.setEnabled(id, true);
        let beginLogout!: () => void;
        let finishLogout!: () => void;
        const loggingOut = new Promise<void>((resolve) => {
            beginLogout = resolve;
        });
        run.mockImplementationOnce((_command, _args) => {
            beginLogout();
            return new Promise((resolve) => {
                finishLogout = () => resolve({ code: 0, stdout: '', stderr: '' });
            });
        });
        const disconnecting = service.disconnect(id);
        try {
            await loggingOut;
            const calls = run.mock.calls.length;
            await service.refresh(id);
            expect(run).toHaveBeenCalledTimes(calls);
            for (const action of ['install', 'auth'] as const) {
                await expect(service.start(id, action)).rejects.toThrow('操作中');
            }
            await expect(service.execute(id, ['meeting', 'list'])).rejects.toThrow('操作中');
            const disabled = vi.fn();
            const toggling = service.setEnabled(id, false).then(disabled);
            await expect(service.setEnabled(otherId, true)).resolves.toMatchObject({ enabled: true });
            expect(disabled).not.toHaveBeenCalled();
            finishLogout();
            await disconnecting;
            await toggling;
            expect(service.view(id)).toMatchObject({ enabled: false, configured: false });
        } finally {
            finishLogout?.();
            await disconnecting;
        }
    });

    it('cancels and waits for an active tool before starting logout', async () => {
        await installed();
        loggedIn = true;
        await service.setEnabled(id, true);
        let beginTool!: (signal: AbortSignal | undefined) => void;
        let finishTool!: () => void;
        const toolRunning = new Promise<AbortSignal | undefined>((resolve) => {
            beginTool = resolve;
        });
        run.mockResolvedValueOnce({ code: 0, stdout: 'Logged in as fixture', stderr: '' });
        run.mockImplementationOnce((_command, _args, options) => {
            beginTool(options?.signal);
            return new Promise((resolve) => {
                finishTool = () => resolve({ code: 0, stdout: 'fixture result', stderr: '' });
            });
        });
        const tool = service.execute(id, ['meeting', 'list']);
        const outcome = tool.catch((error: unknown) => error);
        const signal = await toolRunning;
        const disconnecting = service.disconnect(id);
        try {
            await setImmediate();
            expect(signal?.aborted).toBe(true);
            expect(run.mock.calls.some(([, args]) => args.includes('logout'))).toBe(false);
            finishTool();
            expect(await outcome).toMatchObject({ message: expect.stringContaining('取消') });
            await disconnecting;
            expect(run.mock.calls.some(([, args]) => args.includes('logout'))).toBe(true);
        } finally {
            finishTool();
            await Promise.allSettled([tool, disconnecting]);
        }
    });

    it('安装到独立目录，校验组件；未登录时不挂 SDK 工具', async () => {
        expect(service.view(id).status).toBe('not-installed');
        await expect(service.start(id, 'auth')).rejects.toThrow('先安装');
        expect((await service.start(id, 'install')).status).toBe('installing');
        await expect(service.start(id, 'install')).rejects.toThrow('操作中');
        await vi.waitFor(() => expect(service.view(id).status).toBe('disconnected'));
        expect(run).toHaveBeenCalledWith(
            'npm',
            expect.arrayContaining([
                '--prefix',
                path.join(temp.root, 'runtime', id),
                '--ignore-scripts',
                '@tencentcloud/tmeet@1.1.1'
            ]),
            expect.any(Object)
        );
        expect(await createCliConnectorTools(service)).toEqual({});
        expect((await fs.stat(path.join(temp.root, 'cli-state.json'))).mode & 0o777).toBe(0o600);
    });

    it('登录后 SDK tool 可执行，暂停/过期/断开后不可执行，重启后检查实际登录状态', async () => {
        await installed();
        await service.start(id, 'auth');
        await vi.waitFor(() => expect(service.view(id).status).toBe('connected'));
        const tools = await createCliConnectorTools(service);
        expect(Object.keys(tools)).toEqual(['connector_cli_tencent_meeting']);
        await expect(service.execute(id, ['meeting', 'list', '--config', '/tmp/x'])).rejects.toThrow('参数');
        const tool = tools.connector_cli_tencent_meeting!;
        expect(
            await tool.execute!(
                { args: ['meeting', 'list'] },
                { toolCallId: 'fixture', messages: [], context: undefined }
            )
        ).toMatchObject({ exitCode: 0 });
        await expect(service.execute(id, ['auth', 'status'])).rejects.toThrow('不属于');
        await service.setEnabled(id, false);
        expect(service.view(id).status).toBe('disabled');
        await expect(service.execute(id, ['meeting', 'list'])).rejects.toThrow('停用');
        await service.setEnabled(id, true);
        expect(service.view(id).status).toBe('connected');
        loggedIn = false;
        await expect(service.execute(id, ['meeting', 'list'])).rejects.toThrow('停用');
        const restarted = new CliConnectorService(temp.root, connectorDefinitions, run);
        expect((await restarted.refresh(id)).status).toBe('disconnected');
        await restarted.dispose();
        await service.disconnect(id);
        expect(service.view(id).configured).toBe(false);
        expect(run.mock.calls.some(([, args]) => args.includes('logout'))).toBe(true);
    });

    it('授权进程只暴露白名单 URL；取消会终止进程且不标为已连接', async () => {
        await installed();
        let aborted = false;
        run.mockImplementationOnce(async (_command, _args, options) => {
            options?.onOutput?.('https://evil.invalid/auth https://meeting.tencent.com/authorize?code=fixture');
            return new Promise((resolve) =>
                options?.signal?.addEventListener(
                    'abort',
                    () => {
                        aborted = true;
                        resolve({ code: -1, stdout: '', stderr: '' });
                    },
                    { once: true }
                )
            );
        });
        await service.start(id, 'auth');
        await vi.waitFor(() => expect(service.view(id).authorizationUrl).toContain('https://meeting.tencent.com/'));
        expect(JSON.stringify(service.view(id))).not.toContain('evil.invalid');
        await service.setEnabled(id, false);
        expect(aborted).toBe(true);
        expect(service.view(id).configured).toBe(false);
        expect(service.view(id).authorizationUrl).toBeUndefined();
    });

    it('安装失败和退出失败如实报告，不伪造成功', async () => {
        run.mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'fixture-secret' });
        await service.start(id, 'install');
        await vi.waitFor(() => expect(service.view(id).status).toBe('failed'));
        expect(JSON.stringify(service.view(id))).not.toContain('fixture-secret');
        expect(service.view(id).installed).toBe(false);
        await service.start(id, 'install');
        await vi.waitFor(() => expect(service.view(id).status).toBe('disconnected'));
        expect(service.view(id).installed).toBe(true);
        await installed();
        run.mockResolvedValueOnce({ code: 1, stdout: '', stderr: 'logout failure' });
        await expect(service.disconnect(id)).rejects.toThrow('退出授权失败');
    });
});

it('does not create a lazy CLI service after process shutdown starts', async () => {
    const closing = disposeCliConnectors();
    expect(() => getCliConnectorService()).toThrow('已关闭');
    await closing;
    expect(() => getCliConnectorService()).toThrow('已关闭');
});
