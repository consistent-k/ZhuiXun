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
        work = path.join(root, 'project "$ 空格');
        scratch = path.join(root, 'scratch');
        await fs.mkdir(work);
        await fs.mkdir(scratch);
        await fs.writeFile(path.join(root, 'outside'), 'outside');
        await fs.writeFile(path.join(work, '.env'), 'private');
        await fs.writeFile(path.join(work, 'note'), 'ok');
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
    it('通过实际 Bash 工具执行时保留目录名，命令无法读取相邻文件', async () => {
        vi.stubEnv('HOME', root);
        vi.stubEnv('TMPDIR', root);
        vi.stubEnv('SETTINGS_CONFIG_PATH', path.join(root, 'settings.json'));
        try {
            const { createShellTools } = await import('@/agent/tools/shell-tools');
            const { WORKSPACE_DIR } = await import('@/config/shell');
            expect(WORKSPACE_DIR).toBe(path.join(root, 'zhuixun-workspace'));
            const tools = await createShellTools(root, {
                primaryDir: work,
                scratchDir: path.join(WORKSPACE_DIR, 'chat'),
                sandbox: { mode: 'readonly', network: 'deny' }
            });
            // 真实目录检索必须排除硬链接，同时保留正常匹配和 glob 过滤。
            await fs.mkdir(path.join(work, 'nested'));
            await fs.link(path.join(root, 'outside'), path.join(work, 'nested', 'linked.txt'));
            await fs.writeFile(path.join(work, 'nested', 'normal.txt'), 'normal');
            const grep = await tools.Grep!.execute!(
                { pattern: 'NORMAL|outside|ok', ignoreCase: true, glob: '*.txt' },
                { toolCallId: 'grep', messages: [], context: undefined }
            );
            expect(grep).toMatchObject({ matched: true, output: expect.stringContaining('normal.txt:1:normal') });
            expect(JSON.stringify(grep)).not.toMatch(/outside|linked.txt|note:1:ok/);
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
        expect((await run('cat note > result && cat result')).stdout).toBe('ok');
        expect((await run('cat note', false, true)).stdout).toBe('ok');
    });
    it('只读模式可写独立临时空间，保护项目和同级目录', async () => {
        expect((await run('cat note > "$TMPDIR/r" && cat "$TMPDIR/r"', true)).stdout).toBe('ok');
        for (const cmd of [
            'echo x > note',
            'cat ../outside',
            'echo x > ../outside',
            'cat link',
            'cat .env',
            "/bin/sh -c 'cat ../outside'"
        ])
            await expect(run(cmd, cmd.includes('note'))).rejects.toThrow();
        expect(await fs.readFile(path.join(root, 'outside'), 'utf8')).toBe('outside');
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
