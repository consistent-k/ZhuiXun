import { expect, it, vi } from 'vitest';

import { startWithInstanceRetry } from '../electron/start-backend';

const busy = Object.assign(new Error('occupied'), { code: 'ZHUIXUN_BACKEND_BUSY' });

it('只在用户选择重试后重新申请后端', async () => {
    const start = vi.fn().mockRejectedValueOnce(busy).mockResolvedValueOnce('ready');
    const prompt = vi.fn().mockResolvedValue({ response: 0 });
    expect(await startWithInstanceRetry(start, prompt)).toBe('ready');
    expect(start).toHaveBeenCalledTimes(2);
    expect(prompt).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ cancelId: 1, detail: expect.stringContaining('/exit') })
    );
});

it('取消启动不会重试，其他错误交由启动失败弹窗处理', async () => {
    const start = vi.fn().mockRejectedValueOnce(busy).mockRejectedValueOnce(new Error('failed'));
    const prompt = vi.fn().mockResolvedValue({ response: 1 });
    expect(await startWithInstanceRetry(start, prompt)).toBeUndefined();
    expect(start).toHaveBeenCalledTimes(1);
    await expect(startWithInstanceRetry(start, prompt)).rejects.toThrow('failed');
    expect(prompt).toHaveBeenCalledTimes(1);
});
