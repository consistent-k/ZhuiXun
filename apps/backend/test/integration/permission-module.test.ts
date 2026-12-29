import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPermissionBroker, createPermissionStore, rememberPermission } from '@/modules/permission';

import type { TempData } from '../helpers/temp-data';
import { createTempData } from '../helpers/temp-data';

let temp: TempData;
let file: string;
let store: ReturnType<typeof createPermissionStore>;
beforeEach(async () => {
    temp = await createTempData('zhuixun-permission-');
    file = path.join(temp.permissions, 'permissions.json');
    store = createPermissionStore(file);
});
afterEach(async () => {
    await temp.cleanup();
});

const safeFile = () => path.join(temp.root, 'workspace', 'note.md');

describe('permission module store', () => {
    it.each(['{}', '{bad'])('ignores a delayed cold read after committing newer settings: %s', async (raw) => {
        let release!: (value: string) => void;
        const delayed = new Promise<string>((resolve) => {
            release = resolve;
        });
        const read = vi.spyOn(fs, 'readFile').mockImplementationOnce(() => delayed);
        const loading = store.get();
        try {
            await store.setAutoApproval(false);
            release(raw);
            expect(await loading).toMatchObject({ autoApprovalEnabled: false });
            await expect(store.resolveBashApproval('git status', undefined, undefined, true)).resolves.toBe(
                'user-approval'
            );
            await expect(createPermissionStore(file).get()).resolves.toMatchObject({ autoApprovalEnabled: false });
        } finally {
            release(raw);
            await loading;
            read.mockRestore();
        }
    });

    it('does not carry an uncached strict read failure into a later successful load', async () => {
        await fs.mkdir(temp.permissions, { recursive: true });
        await fs.writeFile(file, '{bad');
        await expect(store.resolveBashApproval('git status', undefined, undefined, true)).rejects.toThrow();
        await fs.writeFile(file, JSON.stringify({ autoApprovalEnabled: false }));
        await expect(store.get()).resolves.toMatchObject({ autoApprovalEnabled: false });
        await expect(store.resolveBashApproval('git status', undefined, undefined, true)).resolves.toBe(
            'user-approval'
        );
    });

    it('returns independent records for remembered rules', async () => {
        await store.remember({ command: 'git status', scope: 'permanent' });
        const snapshot = await store.get();
        snapshot.bash.allow[0]!.head = 'changed';
        expect((await store.get()).bash.allow[0]!.head).toBe('git status');
    });

    it.each([
        { tool: 'Bash', existing: false },
        { tool: 'Bash', existing: true },
        { tool: 'Write', existing: false },
        { tool: 'Write', existing: true }
    ] as const)('isolates $tool result from the stored rule (existing=$existing)', async ({ tool, existing }) => {
        const input = { tool, command: 'git status', filePath: safeFile(), scope: 'permanent' as const };
        if (existing) await store.remember(input);
        const { rule } = await store.remember(input);
        expect(rule).toBeTruthy();
        Object.assign(rule!, { id: 'changed' });
        const state = await store.get();
        const original = tool === 'Bash' ? state.bash.allow[0] : state.write.allow[0];
        expect(original?.id).not.toBe('changed');
        expect(original?.id).toBeTruthy();
    });

    it('captures declarative rules at enqueue time', async () => {
        const rules = { allow: [], ask: [], deny: ['Bash(git status)'] };
        const saving = store.setRules(rules);
        rules.deny.length = 0;
        await expect(saving).resolves.toEqual({ allow: [], ask: [], deny: ['Bash(git status)'] });
        await expect(createPermissionStore(file).getRules()).resolves.toMatchObject({ deny: ['Bash(git status)'] });
    });

    it('loads empty defaults and filters invalid rule shapes', async () => {
        await expect(store.get()).resolves.toEqual({
            version: 3,
            autoApprovalEnabled: true,
            bash: { allow: [] },
            write: { allow: [] },
            rules: { deny: [], ask: [], allow: [] }
        });
        await fs.mkdir(temp.permissions, { recursive: true });
        await fs.writeFile(
            file,
            JSON.stringify({
                version: 2,
                bash: { allow: [null, {}, { id: 1, head: 'git' }, { id: 'valid', head: 'git status' }] },
                write: { allow: [null, {}, { id: 'w', dir: path.dirname(safeFile()) }] }
            })
        );
        const loaded = createPermissionStore(file);
        await expect(loaded.get()).resolves.toMatchObject({
            version: 2,
            autoApprovalEnabled: true,
            bash: { allow: [{ id: 'valid', head: 'git status' }] },
            write: { allow: [{ id: 'w' }] },
            // v2 文件读时补空 rules，不改动既有记忆
            rules: { deny: [], ask: [], allow: [] }
        });
        await fs.writeFile(file, JSON.stringify({ version: 3, autoApprovalEnabled: false }));
        await expect(createPermissionStore(file).get()).resolves.toMatchObject({
            version: 3,
            autoApprovalEnabled: false,
            bash: { allow: [] },
            write: { allow: [] }
        });
    });

    it.each(['{bad', 'null', '{}', '{"bash":{"allow":{}},"write":{"allow":42}}'])(
        'fails closed for corrupt permission file %s',
        async (raw) => {
            await fs.mkdir(temp.permissions, { recursive: true });
            await fs.writeFile(file, raw);
            const loaded = createPermissionStore(file);
            await expect(loaded.resolveBashApproval('git status')).resolves.toBe('user-approval');
            await expect(loaded.resolveWriteApproval(safeFile())).resolves.toBe('user-approval');
        }
    );

    it('serializes persistent rules, deduplicates them and keeps session rules ephemeral', async () => {
        const results = await Promise.all([
            store.remember({ command: 'git status --short', scope: 'permanent' }),
            store.remember({ command: 'git status --branch', scope: 'permanent' }),
            store.remember({ command: 'git log --oneline', scope: 'permanent' }),
            store.remember({ tool: 'Write', filePath: safeFile(), scope: 'permanent' }),
            store.remember({
                tool: 'Write',
                filePath: path.join(path.dirname(safeFile()), 'other.md'),
                scope: 'permanent'
            })
        ]);
        expect(results[0].rule?.id).toBe(results[1].rule?.id);
        expect(results[3].rule?.id).toBe(results[4].rule?.id);
        const data = await store.get();
        expect(data.bash.allow).toHaveLength(2);
        expect(data.write.allow).toHaveLength(1);
        data.bash.allow.length = 0;
        data.write.allow.length = 0;
        await expect(store.get()).resolves.toMatchObject({ bash: { allow: expect.any(Array) } });
        expect((await store.get()).bash.allow).toHaveLength(2);
        await store.remember({ command: 'npm test', scope: 'session', sessionId: 'one' });
        await store.remember({
            tool: 'Write',
            filePath: path.join(temp.root, 'session-work', 'file'),
            scope: 'session',
            sessionId: 'one'
        });
        await expect(store.resolveBashApproval('npm test', 'one')).resolves.toBe('approved');
        await expect(store.resolveBashApproval('npm test', 'other')).resolves.toBe('user-approval');
        await expect(
            store.resolveWriteApproval(path.join(temp.root, 'session-work', 'sub', 'file'), 'one')
        ).resolves.toBe('approved');
        await expect(store.resolveWriteApproval(path.join(temp.root, 'session-work', 'file'), 'other')).resolves.toBe(
            'user-approval'
        );
        const reloaded = createPermissionStore(file);
        await expect(reloaded.resolveBashApproval('git status')).resolves.toBe('approved');
        await expect(reloaded.resolveWriteApproval(safeFile())).resolves.toBe('approved');
        await expect(reloaded.resolveBashApproval('npm test', 'one')).resolves.toBe('user-approval');
        await expect(reloaded.resolveWriteApproval(path.join(temp.root, 'session-work', 'file'), 'one')).resolves.toBe(
            'user-approval'
        );
        await store.deleteRule(results[0].rule!.id);
        await store.deleteRule(results[3].rule!.id);
        await store.deleteRule('missing');
        await expect(store.resolveBashApproval('git status')).resolves.toBe('user-approval');
        await expect(store.resolveWriteApproval(safeFile())).resolves.toBe('user-approval');
    });

    it('rejects unsafe memories and session rules with no session', async () => {
        for (const [command, reason] of [
            ['', 'unsafe'],
            ['git status && echo hi', 'compound'],
            ['rm -rf folder', 'denylisted']
        ]) {
            await expect(store.remember({ command, scope: 'permanent' })).resolves.toEqual({
                rule: null,
                skipped: reason
            });
        }
        await expect(store.remember({ scope: 'permanent' })).resolves.toMatchObject({ skipped: 'unsafe' });
        await expect(store.remember({ command: 'git status', scope: 'session' })).resolves.toMatchObject({
            skipped: 'no-session'
        });
        await expect(store.remember({ tool: 'Write', scope: 'permanent' })).resolves.toMatchObject({
            skipped: 'relative'
        });
        await expect(store.remember({ tool: 'Write', filePath: './file', scope: 'permanent' })).resolves.toMatchObject({
            skipped: 'relative'
        });
        await expect(store.remember({ tool: 'Write', filePath: safeFile(), scope: 'session' })).resolves.toMatchObject({
            skipped: 'no-session'
        });
        for (const dir of [
            '/',
            '/etc',
            '/usr',
            os.homedir(),
            path.join(os.homedir(), '.ssh'),
            path.join(os.homedir(), '.zhuixun')
        ]) {
            await expect(
                store.remember({ tool: 'Write', filePath: path.join(dir, 'file'), scope: 'permanent' })
            ).resolves.toMatchObject({ skipped: 'denylisted' });
            await expect(store.resolveWriteApproval(path.join(dir, 'file'), undefined, { roots: [dir] })).resolves.toBe(
                'user-approval'
            );
        }
    });

    it('enforces the auto-approval toggle but explicit project trust still honors safety boundaries', async () => {
        await store.remember({ command: 'git status', scope: 'permanent' });
        await store.remember({ tool: 'Write', filePath: safeFile(), scope: 'permanent' });
        await store.setAutoApproval(false);
        await expect(store.resolveBashApproval('git status')).resolves.toBe('user-approval');
        await expect(store.resolveWriteApproval(safeFile())).resolves.toBe('user-approval');
        const trust = { roots: [path.dirname(safeFile())] };
        await expect(store.resolveBashApproval('git diff', undefined, trust)).resolves.toBe('approved');
        await expect(store.resolveBashApproval('git diff', undefined, { roots: [] })).resolves.toBe('user-approval');
        for (const cmd of ['rm -rf x', 'git status; echo x', ''])
            await expect(store.resolveBashApproval(cmd, undefined, trust)).resolves.toBe('user-approval');
        await expect(store.resolveWriteApproval(safeFile(), undefined, trust)).resolves.toBe('approved');
        await expect(store.resolveWriteApproval(trust.roots[0], undefined, trust)).resolves.toBe('approved');
        await expect(
            store.resolveWriteApproval(path.join(temp.root, 'workspace-other', 'file'), undefined, trust)
        ).resolves.toBe('user-approval');
        await expect(
            store.resolveWriteApproval(path.join(trust.roots[0], '..', 'outside', 'file'), undefined, trust)
        ).resolves.toBe('user-approval');
        await expect(store.resolveWriteApproval('relative/file', undefined, trust)).resolves.toBe('user-approval');
        await store.setAutoApproval(true);
        await expect(store.resolveBashApproval('git status')).resolves.toBe('approved');
        await expect(store.resolveWriteApproval(safeFile())).resolves.toBe('approved');
    });

    it('does not publish failed persistent changes and recovers subsequent writes', async () => {
        await store.remember({ command: 'git status', scope: 'permanent' });
        const original = await store.get();
        await fs.rm(file);
        await fs.mkdir(file);
        await expect(store.remember({ command: 'git log', scope: 'permanent' })).rejects.toThrow();
        await expect(store.setAutoApproval(false)).rejects.toThrow();
        await expect(store.get()).resolves.toEqual(original);
        await expect(store.resolveBashApproval('git log')).resolves.toBe('user-approval');
        await fs.rm(file, { recursive: true });
        await store.remember({ command: 'git diff', scope: 'permanent' });
        await expect(createPermissionStore(file).resolveBashApproval('git diff')).resolves.toBe('approved');
    });

    it('fails safe on malformed runtime trust and malformed input without masking store persistence errors', async () => {
        const trust = { roots: null } as unknown as { roots: string[] };
        await expect(store.resolveBashApproval('git status', undefined, trust)).resolves.toBe('user-approval');
        await expect(store.resolveWriteApproval(safeFile(), undefined, trust)).resolves.toBe('user-approval');
        await expect(store.resolveBashApproval(null as unknown as string)).resolves.toBe('user-approval');
        await expect(store.resolveWriteApproval(42 as unknown as string)).resolves.toBe('user-approval');
    });
});

describe('permission brokers', () => {
    it('normal mode delegates to the real isolated store with session and project context', async () => {
        await store.remember({ command: 'git status', scope: 'session', sessionId: 's' });
        await store.remember({ tool: 'Write', filePath: safeFile(), scope: 'session', sessionId: 's' });
        const broker = createPermissionBroker({ dangerMode: false, store });
        await expect(broker.resolveBash('git status', { sessionId: 's' })).resolves.toBe('approved');
        await expect(broker.resolveBash('git status', {})).resolves.toBe('user-approval');
        await expect(broker.resolveWrite(safeFile(), { sessionId: 's' })).resolves.toBe('approved');
        await expect(broker.resolveWrite(safeFile(), {})).resolves.toBe('user-approval');
        await expect(broker.resolveBash('git diff', { trust: { roots: [temp.root] } })).resolves.toBe('approved');
        await expect(broker.resolveWrite(safeFile(), { trust: { roots: [temp.root] } })).resolves.toBe('approved');
    });

    it('danger mode deliberately approves unsafe commands at the broker layer', async () => {
        const broker = createPermissionBroker({ dangerMode: true });
        await expect(broker.resolveBash('rm -rf file; echo done', {})).resolves.toBe('approved');
        await expect(broker.resolveWrite('/etc/config', {})).resolves.toBe('approved');
    });

    it('default broker and remember entry point share the safely sandboxed singleton', async () => {
        const broker = createPermissionBroker();
        await rememberPermission({ command: 'git status', scope: 'session', sessionId: 'broker-singleton' });
        await expect(broker.resolveBash('git status', { sessionId: 'broker-singleton' })).resolves.toBe('approved');
    });
});
it('系统目录子树与代理命令不能记住，损坏权限库不覆盖', async () => {
    for (const dir of [
        '/etc/cron.d',
        path.join(os.homedir(), '.ssh/sub'),
        path.join(os.homedir(), '.zhuixun/skills'),
        path.join(os.homedir(), 'Library/LaunchAgents'),
        path.join(os.homedir(), '.config/autostart')
    ])
        expect(
            (await store.remember({ tool: 'Write', scope: 'permanent', filePath: path.join(dir, 'test') })).skipped
        ).toBe('denylisted');
    const { deriveCommandHead } = await import('@/platform/command');
    for (const command of [
        'PATH=x git status',
        'LD_PRELOAD=x git status',
        'env rm',
        'timeout 3 rm',
        'find . -exec echo',
        'Remove-Item x'
    ])
        expect(deriveCommandHead(command).safe).toBe(false);
    await fs.mkdir(temp.permissions, { recursive: true });
    await fs.writeFile(file, '{');
    await expect(
        createPermissionStore(file).remember({ tool: 'Bash', scope: 'permanent', command: 'git status' })
    ).rejects.toThrow();
    expect(await fs.readFile(file, 'utf8')).toBe('{');
});

it('展开主目录后记住写入目录', async () => {
    const { rule } = await store.remember({ tool: 'Write', filePath: '~/notes/a.md', scope: 'permanent' });
    expect(rule).toMatchObject({ dir: path.join(os.homedir(), 'notes') });
    await expect(store.resolveWriteApproval('~/notes/b.md')).resolves.toBe('approved');
    await expect(store.resolveWriteApproval('~/other/b.md')).resolves.toBe('user-approval');
});
