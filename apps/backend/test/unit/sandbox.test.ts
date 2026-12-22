import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { writeChecked, commandEnv, createBoundary, workspacePolicy } from '@/platform/sandbox';
afterEach(() => vi.unstubAllEnvs());
it('本机及隔离命令都不继承无关环境变量', () => {
    for (const name of ['TEST_ONLY_KEY', 'SSH_AUTH_SOCK', 'NODE_OPTIONS', 'BASH_ENV']) {
        vi.stubEnv(name, 'fixture');
        expect(commandEnv()).not.toHaveProperty(name);
        expect(commandEnv('/tmp/private')).not.toHaveProperty(name);
    }
    expect(commandEnv('/tmp/private')).toMatchObject({ HOME: '/tmp/private', TMPDIR: '/tmp/private' });
});

it('隔离目录拒绝密钥、交叠写权限与受保护根，支持普通项目别名', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zx-boundary-'));
    try {
        const project = path.join(root, 'source'),
            extra = path.join(project, 'docs'),
            tmp = path.join(root, 'tmp');
        await fs.mkdir(extra, { recursive: true });
        await fs.mkdir(tmp);
        const boundary = await createBoundary(workspacePolicy, project, tmp);
        for (const name of [
            '.envrc',
            '.git-credentials',
            '.pypirc',
            '.bashrc',
            '.zshrc',
            'id_rsa',
            'id_ed25519',
            'test.PEM',
            'a.key',
            'credentials.json',
            '.azure/config',
            '.password-store/x',
            '.vault-token'
        ]) {
            for (const write of [false, true]) await expect(boundary.check(name, write), name).rejects.toThrow('敏感');
        }
        await boundary.check('src/main.ts', true);
        const warnings: string[] = [];
        await createBoundary(
            { mode: 'readonly', network: 'deny' },
            project,
            project,
            [project, extra, extra],
            warnings
        );
        expect(warnings).toHaveLength(3);
        const readonly = await createBoundary({ mode: 'readonly', network: 'deny' }, project, project);
        await expect(readonly.check('note', true)).rejects.toThrow('只读');
        await expect(createBoundary(workspacePolicy, project, tmp, [extra])).rejects.toThrow('包含');
        await expect(createBoundary(workspacePolicy, extra, tmp, [project])).rejects.toThrow('包含');
        await expect(createBoundary(workspacePolicy, project, tmp, [tmp])).rejects.toThrow('包含');
        const alias = path.join(root, 'alias');
        await fs.symlink(project, alias, 'junction');
        const linked = await createBoundary(workspacePolicy, alias, tmp);
        await linked.check('main.ts');
        await linked.check(path.join(await fs.realpath(project), 'main.ts'));
        await fs.unlink(alias);
        await fs.mkdir(path.join(root, '.ssh'));
        await fs.symlink(path.join(root, '.ssh'), alias, 'junction');
        await expect(linked.check('main.ts')).rejects.toThrow('变化');
        await expect(createBoundary(workspacePolicy, alias, tmp)).rejects.toThrow('工作目录');
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});

it('新建后目录复核失败时只清理本次独占创建的空文件', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zx-create-'));
    try {
        const file = path.join(root, 'new');
        const check = vi
            .fn(async () => {})
            .mockResolvedValueOnce(undefined)
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(Error('目录变化'));
        await expect(
            writeChecked({ check } as unknown as Parameters<typeof writeChecked>[0], file, 'content', true)
        ).rejects.toThrow('目录变化');
        await expect(fs.lstat(file)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});
