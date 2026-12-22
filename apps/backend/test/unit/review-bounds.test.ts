import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { repetitionOf } from '@/agent/loop/guard';
import { writeFileAtomic, writeFileAtomicSync } from '@/config/atomic-json';
import { CommandStore } from '@/modules/commands/store';
import { searchConversationBodies } from '@/modules/conversations/search';
it('文件默认私有、超长命令模板不可读取', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'zx-mode-'));
    try {
        const file = path.join(root, 'commands', 'large.md');
        await writeFileAtomic(file, 'x'.repeat(100000));
        if (process.platform !== 'win32') {
            expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
            expect((await fs.stat(path.dirname(file))).mode & 0o777).toBe(0o700);
        }
        expect(await new CommandStore(path.dirname(file)).get('large')).toBeNull();
        writeFileAtomicSync(file, 'safe');
        if (process.platform !== 'win32') expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
    } finally {
        await fs.rm(root, { recursive: true, force: true });
    }
});
it('正文命中封顶且停止读取后续会话', async () => {
    const get = vi.fn(async () => ({ messages: [{ id: 'm', role: 'user', content: 'example' }] }));
    const result = await searchConversationBodies(
        { list: async () => Array.from({ length: 205 }, (_, i) => ({ id: String(i) })), get } as never,
        'example',
        new AbortController().signal
    );
    expect(result.hits).toHaveLength(200);
    expect(result.truncated).toBe(true);
    expect(get).toHaveBeenCalledTimes(200);
});
it('历史工具输出仅序列化一次', () => {
    const read = vi.fn(() => 'x'.repeat(10000));
    const step = {
        content: [
            {
                type: 'tool-result',
                toolName: 'T',
                output: {
                    get value() {
                        return read();
                    }
                }
            }
        ]
    };
    repetitionOf([step]);
    expect(repetitionOf([step, step]).count).toBe(2);
    expect(read).toHaveBeenCalledOnce();
});
