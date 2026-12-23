import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

// 同毫秒可多次重置。以独占硬链接发布原文件，既不覆盖旧备份，也不在备份失败时移除源文件。
export async function quarantineCorrupt(file: string): Promise<void> {
    const base = file + '.corrupt-' + Date.now();
    let backup = base;
    for (;;) {
        try {
            await fs.link(file, backup);
            break;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
            backup = base + '-' + randomUUID();
        }
    }
    await fs.unlink(file);
}
