import { expect, it } from 'vitest';

import { DelegationQueue } from '@/agent/tools/delegation/delegation-queue';

it('最多并行四项，排队取消不占用释放出来的槽位，累计最多十六项', async () => {
    const queue = new DelegationQueue();
    expect(await queue.acquire()).toBe(true);
    expect(await queue.acquire()).toBe(true);
    expect(await queue.acquire()).toBe(true);
    expect(await queue.acquire()).toBe(true);
    const abort = new AbortController();
    const canceled = queue.acquire(abort.signal);
    const order: number[] = [];
    const a = queue.acquire().then(() => order.push(1));
    const b = queue.acquire().then(() => order.push(2));
    abort.abort();
    await expect(canceled).rejects.toMatchObject({ name: 'AbortError' });
    expect(order).toEqual([]);
    queue.release();
    await a;
    expect(order).toEqual([1]);
    queue.release();
    await b;
    expect(order).toEqual([1, 2]);
    queue.release();
    queue.release();
    expect(await queue.acquire()).toBe(true);
    queue.release();
    queue.release();
    queue.release();
    for (let i = 8; i < 16; i++) {
        expect(await queue.acquire()).toBe(true);
        queue.release();
    }
    expect(await queue.acquire()).toBe(false);
    expect(await new DelegationQueue().acquire()).toBe(true);
});
