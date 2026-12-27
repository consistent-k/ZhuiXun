import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { it, expect, describe, beforeAll, afterAll, vi } from 'vitest';

import { createBoundary, sandboxProblem } from '@/platform/sandbox';

describe.skipIf(process.platform !== 'darwin')('macOS 系统沙盒真实进程', () => {
    let root: string, work: string, scratch: string;
    beforeAll(async () => {
        root = await fs.mkdtemp(path.join(os.tmpdir(), 'zx-native-'));
        work = path.join(root, 'build', 'project "$ 空格');
        scratch = path.join(root, 'scratch');
        await fs.mkdir(work, { recursive: true });
        await fs.mkdir(scratch);
        await fs.writeFile(path.join(root, 'build', 'outside'), 'outside');
        await fs.writeFile(path.join(work, '.env'), 'private');
        await fs.writeFile(path.join(work, 'note'), 'ok');
        for (const name of ['id_rsa', '.envrc', 'server.PEM']) await fs.writeFile(path.join(work, name), 'private');
        await fs.symlink('../outside', path.join(work, 'link'));
    });
    afterAll(async () => {
        if (root) await fs.rm(root, { recursive: true, force: true });
    });
    async function run(command: string, readonly = false, allow = false) {
        const b = await createBoundary(
            { mode: readonly ? 'readonly' : 'workspace', network: allow ? 'allow' : 'ask' },
            work,
            scratch
        );
        const cmd = b.command(command);
        return promisify(execFile)(cmd.bin, cmd.args, { env: cmd.env, cwd: work, timeout: 3500 });
    }
    it('临时目录创建失败后可重新自检，成功才缓存', async () => {
        const mkdir = vi.spyOn(fs, 'mkdtemp').mockRejectedValueOnce(new Error('temporary failure'));
        try {
            expect(await sandboxProblem()).toContain('自检失败');
            expect(await sandboxProblem()).toBeUndefined();
            expect(await sandboxProblem()).toBeUndefined();
            expect(mkdir).toHaveBeenCalledTimes(2);
        } finally {
            mkdir.mockRestore();
        }
    });
    it('通过实际 Bash 工具执行时保留目录名，命令无法读取相邻文件', async () => {
        vi.stubEnv('HOME', root);
        vi.stubEnv('TMPDIR', root);
        vi.stubEnv('SETTINGS_CONFIG_PATH', path.join(root, 'settings.json'));
        try {
            const { createShellTools } = await import('@/agent/tools/shell/shell-tools');
            const { WORKSPACE_DIR } = await import('@/config/shell');
            expect(WORKSPACE_DIR).toBe(path.join(root, 'zhuixun-workspace'));
            const tools = await createShellTools(root, {
                primaryDir: work,
                scratchDir: path.join(WORKSPACE_DIR, 'chat'),
                sandbox: { mode: 'readonly', network: 'deny' }
            });
            // 真实目录检索必须排除硬链接，同时保留正常匹配和 glob 过滤。
            await fs.mkdir(path.join(work, 'nested'));
            await fs.link(path.join(root, 'build', 'outside'), path.join(work, 'nested', 'linked.txt'));
            await fs.writeFile(path.join(work, 'nested', 'normal.txt'), 'normal');
            await fs.mkdir(path.join(work, 'node_modules'));
            await fs.writeFile(path.join(work, 'node_modules', 'dependency.txt'), 'outside');
            const grep = await tools.Grep!.execute!(
                { pattern: 'NORMAL|outside|ok', ignoreCase: true, glob: '*.txt' },
                { toolCallId: 'grep', messages: [], context: undefined }
            );
            expect(grep).toMatchObject({ matched: true, output: expect.stringContaining('normal.txt:1:normal') });
            expect(JSON.stringify(grep)).not.toMatch(/outside|linked.txt|note:1:ok/);
            // 从上层搜索时跳过依赖目录，但显式指定它时仍能检索。
            expect(
                await tools.Grep!.execute!(
                    { path: 'node_modules', pattern: 'outside' },
                    { toolCallId: 'direct', messages: [], context: undefined }
                )
            ).toMatchObject({ matched: true });
            const { executeHookCommand } = await import('@/modules/hooks/runner');
            const extra = path.join(root, 'extra');
            await fs.mkdir(extra);
            await fs.writeFile(path.join(extra, 'readme'), 'hook-ok');
            const parent = path.join(WORKSPACE_DIR, 'chat');
            await fs.writeFile(path.join(parent, 'keep'), 'parent');
            const result = await executeHookCommand(
                {
                    command:
                        'printf test > "$TMPDIR/keep" && cat "$EXTRA/readme" && ! touch "$EXTRA/new" && ! cat "$PARENT/keep" && echo "$TMPDIR"',
                    timeout: 5
                },
                {},
                { EXTRA: extra, PARENT: parent },
                work,
                { sandbox: { mode: 'workspace', network: 'ask' }, scratchDir: parent, additionalDirs: [extra] }
            );
            expect(result.exitCode, result.stderr + result.spawnError).toBe(0);
            expect(result.stdout).toContain('hook-ok');
            const tmp = result.stdout.slice('hook-ok'.length).trim();
            expect(tmp).toContain('hook-');
            await expect(fs.stat(tmp)).rejects.toMatchObject({ code: 'ENOENT' });
            expect(await fs.readFile(path.join(parent, 'keep'), 'utf8')).toBe('parent');
            const child = await createShellTools(root, {
                primaryDir: work,
                scratchDir: parent,
                delegated: true,
                sandbox: { mode: 'readonly', network: 'deny' }
            });
            for (const name of ['Bash', 'Edit', 'Write']) expect(child).not.toHaveProperty(name);
            expect(
                await child.Read!.execute!(
                    { path: 'note' },
                    { toolCallId: 'evidence', messages: [], context: undefined }
                )
            ).toMatchObject({ content: 'ok' });
            await expect(
                child.Read!.execute!(
                    { path: path.join(parent, 'keep') },
                    { toolCallId: 'child', messages: [], context: undefined }
                )
            ).rejects.toThrow('工作区外');
            const bash = (command: string) =>
                tools.Bash!.execute!({ command }, { toolCallId: 'contract', messages: [], context: undefined });
            expect(await bash('cat note')).toMatchObject({ stdout: 'ok', exitCode: 0 });
            expect(await bash('cat ../outside')).toMatchObject({ stdout: '', exitCode: 1 });
        } finally {
            vi.unstubAllEnvs();
        }
    });
    it('自检及普通工作区读写', async () => {
        expect(await sandboxProblem()).toBeUndefined();
        const shared = await createBoundary({ mode: 'readonly', network: 'deny' }, work, work);
        const cmd = shared.command('echo denied > should-not-exist');
        await expect(
            promisify(execFile)(cmd.bin, cmd.args, { env: cmd.env, cwd: work, timeout: 3000 })
        ).rejects.toThrow();
        expect((await run('cat note > result && cat result')).stdout).toBe('ok');
        await expect(run('cat note', false, true)).rejects.toThrow('开放网络');
    });
    it('只读模式可写独立临时空间，保护项目和同级目录', async () => {
        expect((await run('cat note > "$TMPDIR/r" && cat "$TMPDIR/r"', true)).stdout).toBe('ok');
        for (const cmd of [
            'echo x > note',
            'cat ../outside',
            'echo x > ../outside',
            'cat link',
            'cat .env',
            'cat .envrc',
            'cat id_rsa',
            'cat server.PEM',
            "/bin/sh -c 'cat ../outside'"
        ])
            await expect(run(cmd, cmd.includes('note'))).rejects.toThrow();
        expect(await fs.readFile(path.join(root, 'build', 'outside'), 'utf8')).toBe('outside');
    });
    it('未授权的本机网络连接被拒绝', async () => {
        const server = net.createServer((socket) => socket.end());
        await new Promise<void>((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
        try {
            const addr = server.address() as net.AddressInfo;
            await expect(run('echo check > /dev/tcp/127.0.0.1/' + addr.port)).rejects.toThrow(
                /Operation not permitted/
            );
        } finally {
            server.close();
        }
    });
});
