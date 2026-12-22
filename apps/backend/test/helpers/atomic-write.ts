import fs from 'node:fs/promises';

import { vi } from 'vitest';

// 原子写在临时文件句柄上写入。只让目标的第一次写入失败，真实执行关闭、清理和重试。
export function failNextAtomicWrite(file: string, error: Error) {
    const open = fs.open.bind(fs);
    const spy = vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
        const handle = await open(...args);
        if (args[1] === 'wx' && String(args[0]).startsWith(file + '.')) {
            spy.mockRestore();
            vi.spyOn(handle, 'writeFile').mockRejectedValueOnce(error);
        }
        return handle;
    });
}
