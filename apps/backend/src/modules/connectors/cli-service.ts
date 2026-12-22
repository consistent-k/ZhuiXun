import fs from 'node:fs';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import type { ConnectorConnection } from '@zhuixun/shared';

import { KeyedSerialQueue, SerialQueue, writeFileAtomic } from '@/config/atomic-json';
import { paths } from '@/config/paths';

import { connectorDefinitions, type ConnectorDefinition } from './catalog';
import { runConnectorCommand, type CommandOptions, type CommandResult, type CommandRunner } from './command';

interface Entry {
    enabled: boolean;
    configured: boolean;
}
interface Job {
    action: 'install' | 'auth';
    controller: AbortController;
    done: Promise<void>;
    url?: string;
    error?: string;
}

interface StatusCheck {
    controller: AbortController;
    result: Promise<ConnectorConnection>;
}

interface ActiveCommand {
    controller: AbortController;
    result: Promise<CommandResult>;
}

const busyMessage = '连接器正在操作中，请稍后再试';

/** CLI 生命周期真源：同应用操作互斥；关闭/禁用先取消在途进程；凭证由官方 CLI 管理。 */
export class CliConnectorService {
    private entries: Record<string, Entry> = {};
    private jobs = new Map<string, Job>();
    private installationFailures = new Set<string>();
    private errors = new Map<string, string>();
    private checks = new Map<string, StatusCheck>();
    private readonly changes = new KeyedSerialQueue();
    private readonly writes = new SerialQueue();
    private readonly lifetime = new AbortController();
    private readonly commands = new Map<string, Set<ActiveCommand>>();
    private readonly pendingLogout = new Set<string>();
    private closing?: Promise<void>;
    constructor(
        private root = paths.connectorsDir(),
        private definitions = connectorDefinitions,
        private run: CommandRunner = runConnectorCommand
    ) {
        try {
            const data = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, Entry>;
            for (const [id, entry] of Object.entries(data))
                if (entry && typeof entry.enabled === 'boolean' && typeof entry.configured === 'boolean')
                    this.entries[id] = entry;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw new Error('连接器状态文件损坏，请检查本地配置', { cause: error });
        }
    }
    private get file() {
        return path.join(this.root, 'cli-state.json');
    }
    private definition(id: string) {
        const definition = this.definitions.find((item) => item.app.id === id && item.cli);
        if (!definition?.cli) throw new Error('CLI 连接器不存在');
        return definition as ConnectorDefinition & { cli: NonNullable<ConnectorDefinition['cli']> };
    }
    private installDir(id: string) {
        return path.join(this.root, 'runtime', id);
    }
    private executable(id: string): { command: string; args: string[] } | undefined {
        const { cli } = this.definition(id);
        const packageDir = path.join(this.installDir(id), 'node_modules', cli.package.name);
        try {
            const manifest = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')) as {
                version?: string;
                bin?: Record<string, string>;
            };
            const bin = manifest.bin?.[cli.package.bin];
            if (manifest.version !== cli.package.version || !bin) return;
            const entry = path.resolve(packageDir, bin);
            if (!entry.startsWith(packageDir + path.sep) || !fs.existsSync(entry)) return;
            return /\.[cm]?js$/i.test(entry) ? { command: 'node', args: [entry] } : { command: entry, args: [] };
        } catch {
            return;
        }
    }
    private entry(id: string): Entry | undefined {
        return this.pendingLogout.has(id) ? undefined : this.entries[id];
    }

    private commitEntry(id: string, entry?: Entry): Promise<void> {
        return this.writes.run(async () => {
            // 基于最近成功的提交生成文件，某个连接器写入失败不能进入下一次全量快照。
            const next = { ...this.entries };
            if (entry) next[id] = entry;
            else delete next[id];
            await writeFileAtomic(this.file, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
            this.entries = next;
            this.pendingLogout.delete(id);
        });
    }

    private assertOpen(): void {
        if (this.lifetime.signal.aborted) throw new Error('连接器服务已关闭');
    }

    private assertAvailable(id: string): void {
        this.assertOpen();
        if (this.changes.hasPending(id) || this.jobs.has(id)) throw new Error(busyMessage);
    }

    private async invoke(id: string, command: string, args: string[], options: CommandOptions) {
        this.assertOpen();
        const controller = new AbortController();
        const signals = [this.lifetime.signal, controller.signal];
        if (options.signal) signals.push(options.signal);
        const result = this.run(command, args, { ...options, signal: AbortSignal.any(signals) });
        const running = this.commands.get(id) ?? new Set<ActiveCommand>();
        const active = { controller, result };
        running.add(active);
        this.commands.set(id, running);
        try {
            const completion = await result;
            if (controller.signal.aborted) throw new Error('连接器操作已取消');
            return completion;
        } finally {
            running.delete(active);
            if (!running.size) this.commands.delete(id);
        }
    }
    view(id: string): ConnectorConnection {
        this.definition(id);
        const entry = this.entry(id),
            job = this.jobs.get(id),
            error = this.errors.get(id);
        const installed = !!this.executable(id) && !this.installationFailures.has(id);
        return {
            id,
            installed,
            enabled: entry?.enabled ?? false,
            configured: entry?.configured ?? false,
            ...(this.pendingLogout.has(id) ? { cleanupPending: true } : {}),
            toolCount: entry?.configured && entry.enabled ? 1 : 0,
            status: job
                ? job.action === 'install'
                    ? 'installing'
                    : 'authorizing'
                : error
                  ? 'failed'
                  : !installed
                    ? 'not-installed'
                    : entry?.enabled === false && entry.configured
                      ? 'disabled'
                      : entry?.configured
                        ? 'connected'
                        : 'disconnected',
            authorizationUrl: job?.url,
            error
        };
    }
    async refresh(id: string): Promise<ConnectorConnection> {
        if (this.changes.hasPending(id)) return this.view(id);
        return this.refreshStatus(id);
    }

    private async refreshStatus(id: string): Promise<ConnectorConnection> {
        if (this.lifetime.signal.aborted || this.jobs.has(id)) return this.view(id);
        const current = this.checks.get(id);
        if (current) return current.result;
        const controller = new AbortController();
        const result = this.check(id, controller.signal).finally(() => this.checks.delete(id));
        this.checks.set(id, { controller, result });
        return result;
    }
    private async check(id: string, signal: AbortSignal) {
        const { cli } = this.definition(id),
            executable = this.executable(id),
            entry = this.entry(id);
        if (!executable || !entry?.enabled || this.installationFailures.has(id)) return this.view(id);
        let result: CommandResult;
        try {
            result = await this.invoke(id, executable.command, [...executable.args, ...cli.statusArgs], {
                timeoutMs: 15_000,
                signal
            });
        } catch (error) {
            if (signal.aborted || this.lifetime.signal.aborted) return this.view(id);
            throw error;
        }
        // 取消或关闭后，即使进程晚返回成功，也不能发布已经失效的检查结果。
        if (signal.aborted || this.lifetime.signal.aborted || this.entry(id) !== entry) return this.view(id);
        const output = result.stdout + result.stderr;
        const configured = result.code === 0 && cli.statusSuccess.test(output) && !cli.statusFailure.test(output);
        if (entry.configured !== configured) await this.commitEntry(id, { enabled: entry.enabled, configured });
        if (!configured) this.errors.delete(id);
        return this.view(id);
    }
    async list() {
        return Promise.all(this.definitions.filter((item) => item.cli).map((item) => this.refresh(item.app.id)));
    }
    async start(id: string, action: 'install' | 'auth'): Promise<ConnectorConnection> {
        this.assertAvailable(id);
        const { cli } = this.definition(id);
        if (this.checks.has(id) || this.commands.has(id)) throw new Error(busyMessage);
        const executable = this.executable(id);
        if (action === 'auth' && (!executable || this.installationFailures.has(id)))
            throw new Error('请先安装应用组件');
        this.errors.delete(id);
        if (action === 'install') this.installationFailures.delete(id);
        const job: Job = { action, controller: new AbortController(), done: Promise.resolve() };
        this.jobs.set(id, job);
        job.done = (async () => {
            try {
                await this.commitEntry(id, { enabled: true, configured: this.entry(id)?.configured ?? false });
                if (job.controller.signal.aborted) return;
                const result =
                    action === 'install'
                        ? await this.invoke(
                              id,
                              'npm',
                              [
                                  'install',
                                  '--prefix',
                                  this.installDir(id),
                                  '--omit=dev',
                                  '--no-audit',
                                  '--no-fund',
                                  '--ignore-scripts',
                                  `${cli.package.name}@${cli.package.version}`
                              ],
                              { signal: job.controller.signal, timeoutMs: 180_000 }
                          )
                        : await this.invoke(id, executable!.command, [...executable!.args, ...cli.loginArgs], {
                              signal: job.controller.signal,
                              timeoutMs: 300_000,
                              onOutput: (output) => {
                                  if (job.controller.signal.aborted || this.lifetime.signal.aborted) return;
                                  for (const match of stripVTControlCharacters(output).matchAll(
                                      /https:\/\/[^\s<>"']+/g
                                  )) {
                                      try {
                                          const url = new URL(match[0]);
                                          if (!url.username && !url.password && cli.authHosts.includes(url.hostname))
                                              job.url = url.toString();
                                      } catch {
                                          /* CLI 输出中非 URL 片段不参与授权。 */
                                      }
                                  }
                              }
                          });
                if (job.controller.signal.aborted) return;
                if (result.code !== 0)
                    throw new Error(action === 'install' ? '安装失败，请检查网络后重试' : '授权未完成，请重新连接');
                const installed = this.executable(id);
                if (!installed) throw new Error('未找到应用组件，请重新安装');
                if (action === 'install') {
                    const version = await this.invoke(id, installed.command, [...installed.args, ...cli.versionArgs], {
                        timeoutMs: 15_000,
                        signal: job.controller.signal
                    });
                    if (job.controller.signal.aborted) return;
                    if (version.code !== 0) throw new Error('应用组件无法运行，请重新安装');
                }
                this.jobs.delete(id);
                await this.refresh(id);
            } catch (error) {
                if (!job.controller.signal.aborted && !this.lifetime.signal.aborted) {
                    // 安装或版本校验失败时仍可能留下入口文件，不能据此误显示为可授权。
                    if (action === 'install') this.installationFailures.add(id);
                    this.errors.set(id, error instanceof Error ? error.message : '连接失败，请重试');
                }
            } finally {
                if (this.jobs.get(id) === job) this.jobs.delete(id);
            }
        })();
        return this.view(id);
    }
    private async cancel(id: string) {
        const job = this.jobs.get(id);
        const check = this.checks.get(id);
        const commands = [...(this.commands.get(id) ?? [])];
        job?.controller.abort();
        check?.controller.abort();
        for (const command of commands) command.controller.abort();
        await Promise.allSettled([job?.done, check?.result, ...commands.map(({ result }) => result)]);
    }

    private change(id: string, action: () => Promise<ConnectorConnection>) {
        this.assertOpen();
        return this.changes.run(id, async () => {
            await this.cancel(id);
            this.assertOpen();
            return action();
        });
    }

    async setEnabled(id: string, enabled: boolean) {
        this.definition(id);
        return this.change(id, async () => {
            await this.commitEntry(id, { enabled, configured: this.entry(id)?.configured ?? false });
            this.errors.delete(id);
            return enabled ? this.refreshStatus(id) : this.view(id);
        });
    }
    async disconnect(id: string) {
        const { cli } = this.definition(id);
        return this.change(id, async () => {
            const executable = this.executable(id);
            if (executable && !this.pendingLogout.has(id)) {
                const result = await this.invoke(id, executable.command, [...executable.args, ...cli.logoutArgs], {
                    timeoutMs: 15_000
                });
                this.assertOpen();
                if (result.code !== 0) throw new Error('退出授权失败，请重试');
                // 只有官方 CLI 已成功退出授权，后续重试才可跳过该命令。
                this.pendingLogout.add(id);
            }
            await this.commitEntry(id);
            this.errors.delete(id);
            return this.view(id);
        });
    }
    async execute(id: string, args: string[], signal?: AbortSignal) {
        this.assertAvailable(id);
        const { cli } = this.definition(id);
        // 工具闭包可能早于授权失效创建，执行前复查官方登录态，防止继续使用过期连接。
        if ((await this.refresh(id)).status !== 'connected')
            throw new Error('应用未连接或已停用，请在连接器页面重新连接');
        this.assertAvailable(id);
        if (!cli.allowedCommands.some((prefix) => prefix.every((word, index) => args[index] === word)))
            throw new Error('该命令不属于此连接器开放的操作');
        // 命令前缀不能约束后续全局选项，仅开放连接器声明的会议参数。
        if (args[0] === 'meeting') {
            const flags: Record<string, string[]> = {
                list: ['--start', '--end', '--page', '--page-size'],
                get: ['--meeting-id'],
                cancel: ['--meeting-id'],
                create: ['--subject', '--start', '--end'],
                update: ['--meeting-id', '--subject', '--start', '--end']
            };
            const allowed = new Set(['--help', ...(flags[args[1]] ?? [])]);
            if (args.slice(2).some((a) => a.startsWith('-') && !allowed.has(a.split('=')[0])))
                throw new Error('该参数不属于此连接器开放的操作');
        }
        const executable = this.executable(id);
        if (!executable) throw new Error('应用组件不可用，请重新安装');
        const result = await this.invoke(id, executable.command, [...executable.args, ...args], {
            timeoutMs: 60_000,
            signal
        });
        this.assertOpen();
        return {
            exitCode: result.code,
            output: result.stdout,
            ...(result.code !== 0 ? { error: '应用操作失败，请检查参数或重新授权' } : {})
        };
    }
    dispose(): Promise<void> {
        if (this.closing) return this.closing;
        const jobs = [...this.jobs.values()];
        const checks = [...this.checks.values()];
        this.closing = Promise.allSettled([
            ...jobs.map(({ done }) => done),
            ...checks.map(({ result }) => result),
            ...[...this.commands.values()].flatMap((commands) => [...commands].map(({ result }) => result))
        ]).then(() => this.writes.drain());
        this.lifetime.abort();
        for (const job of jobs) job.controller.abort();
        for (const check of checks) check.controller.abort();
        return this.closing;
    }
}

let singleton: CliConnectorService | undefined;
let stopped = false;
export function getCliConnectorService() {
    if (stopped) throw new Error('连接器服务已关闭');
    return (singleton ??= new CliConnectorService());
}
export async function disposeCliConnectors() {
    stopped = true;
    await singleton?.dispose();
    singleton = undefined;
}
