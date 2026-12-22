import fs from 'node:fs/promises';
import path from 'node:path';

import { expect, it, vi } from 'vitest';

import { claimBackendInstance } from '@/bootstrap/instance';
import { ZHUIXUN_HOME } from '@/config/paths';

it('recovers a dead backend claim without removing an active owner', async () => {
    const directory = path.join(ZHUIXUN_HOME, 'runtime');
    const claims = path.join(directory, 'backend-claims');
    const deadPid = process.pid + 1;
    const deadClaim = path.join(claims, `${deadPid}-00000000-0000-0000-0000-000000000000`);
    await fs.mkdir(deadClaim, { recursive: true });
    const kill = vi.spyOn(process, 'kill').mockImplementation((pid) => {
        if (pid === deadPid) throw Object.assign(new Error('process exited'), { code: 'ESRCH' });
        return true;
    });
    try {
        const owner = await claimBackendInstance();
        try {
            await owner.publish(31001, 'first');
            await expect(fs.stat(deadClaim)).rejects.toMatchObject({ code: 'ENOENT' });
            await expect(claimBackendInstance()).rejects.toMatchObject({ code: 'ZHUIXUN_BACKEND_BUSY' });
            expect(await fs.readdir(claims)).toHaveLength(1);
            expect(JSON.parse(await fs.readFile(path.join(directory, 'backend.json'), 'utf8'))).toMatchObject({
                instanceId: 'first'
            });
        } finally {
            await owner.release();
        }
        const next = await claimBackendInstance();
        await next.release();
        expect(await fs.readdir(claims)).toEqual([]);
    } finally {
        kill.mockRestore();
    }
});

it('并发冷启动恰有一个实例成功，旧实例重复退出不影响后继实例', async () => {
    const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => claimBackendInstance()));
    const owners = attempts.filter((result) => result.status === 'fulfilled');
    expect(owners).toHaveLength(1);
    for (const result of attempts) {
        if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'ZHUIXUN_BACKEND_BUSY' });
    }
    const first = owners[0].value;
    await first.release();
    const next = await claimBackendInstance();
    try {
        await next.publish(31002, 'second');
        await first.release();
        const file = path.join(ZHUIXUN_HOME, 'runtime', 'backend.json');
        expect(JSON.parse(await fs.readFile(file, 'utf8')).instanceId).toBe('second');
        await expect(claimBackendInstance()).rejects.toMatchObject({ code: 'ZHUIXUN_BACKEND_BUSY' });
    } finally {
        await next.release();
    }
});
it('EPERM 视为已占用且保留声明', async () => {
    const owner = await claimBackendInstance();
    const spy = vi.spyOn(process, 'kill').mockImplementation(() => {
        throw Object.assign(Error('denied'), { code: 'EPERM' });
    });
    try {
        await expect(claimBackendInstance()).rejects.toMatchObject({ code: 'ZHUIXUN_BACKEND_BUSY' });
    } finally {
        spy.mockRestore();
        await owner.release();
    }
});
