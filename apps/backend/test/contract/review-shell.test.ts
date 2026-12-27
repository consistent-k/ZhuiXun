import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { it, expect, vi } from 'vitest';

import { createShellTools } from '@/agent/tools/shell/shell-tools';
import { PolicyEngine } from '@/modules/permission';
it.skipIf(process.platform === 'win32').each(['ask', 'deny'] as const)(
    '父目录检索遵守 Read %s，停止会终止 sleep 子进程',
    async (decision) => {
        const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'zx-review-')));
        try {
            await fs.mkdir(path.join(root, 'secrets'));
            await fs.writeFile(path.join(root, 'secrets/private.txt'), 'needle-private');
            await fs.writeFile(path.join(root, 'public.txt'), 'needle-public');
            const policy = new PolicyEngine({
                getRules: async () => ({ deny: [], ask: [], allow: [], [decision]: ['Read(secrets/**)'] })
            });
            const tools = await createShellTools(root, {
                primaryDir: root,
                canRead: await policy.readFilter({ cwd: root })
            });
            const opts = { toolCallId: 't', messages: [], context: undefined };
            for (const [tool, pattern] of [
                ['Grep', 'needle'],
                ['Glob', '**/*'],
                ['LS', '*']
            ]) {
                const result = JSON.stringify(await tools[tool].execute!({ path: '.', pattern }, opts));
                expect(result).toContain('public');
                expect(result).not.toContain('secrets');
                expect(result).not.toContain('private.txt');
                expect(result).not.toContain('needle-private');
            }
            const controller = new AbortController();
            const started = performance.now();
            const running = tools.Bash.execute!(
                { command: 'sleep 15 & echo $! > child.pid; wait' },
                { ...opts, abortSignal: controller.signal }
            );
            try {
                await vi.waitFor(async () =>
                    expect(Number(await fs.readFile(path.join(root, 'child.pid'), 'utf8'))).toBeGreaterThan(1)
                );
            } finally {
                controller.abort();
            }
            await running;
            expect(performance.now() - started).toBeLessThan(5000);
            const pid = Number(await fs.readFile(path.join(root, 'child.pid'), 'utf8'));
            await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
        } finally {
            await fs.rm(root, { recursive: true, force: true });
        }
    }
);
