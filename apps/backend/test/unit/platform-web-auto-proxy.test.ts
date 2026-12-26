import type * as Os from 'node:os';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { detectFakeIpProxy } from '@/platform/web/auto-proxy';

const fake = vi.hoisted(() => ({
    servers: vi.fn(),
    lookup: vi.fn(),
    interfaces: vi.fn(),
    command: vi.fn()
}));
vi.mock('node:os', async (importOriginal) => ({
    ...(await importOriginal<typeof Os>()),
    networkInterfaces: fake.interfaces
}));
vi.mock('node:dns/promises', () => ({ getServers: fake.servers, lookup: fake.lookup }));
vi.mock('node:child_process', () => ({
    execFile: (
        file: string,
        args: string[],
        _options: unknown,
        done: (error: Error | null, result: { stdout: string }) => void
    ) => {
        const result = fake.command(file, args);
        done(result instanceof Error ? result : null, { stdout: result });
    }
}));

const listener = ',state,\ncom.nebula.clas.1234,,\ntcp6 *.7890<->*.*,Listen,';
const name = 'com.nebula.clashmi.clashmiServiceSE';
const processInfo = '0 /Library/SystemExtensions/ABC-123/' + name + '.systemextension/Contents/MacOS/' + name;
const target = '172.19.1.5';

beforeEach(() => {
    vi.stubGlobal('process', Object.create(process, { platform: { value: 'darwin' } }));
    fake.servers.mockReturnValue(['172.19.0.2']);
    fake.lookup.mockResolvedValue([{ address: '172.19.1.8' }]);
    fake.interfaces.mockReturnValue({ utun2: [{ address: '172.19.0.1' }] });
    fake.command.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

it('只有隧道、合成 DNS、监听者和签名均匹配才使用代理', async () => {
    fake.command.mockReturnValueOnce(listener).mockReturnValueOnce(processInfo).mockReturnValueOnce('');
    expect(await detectFakeIpProxy(target)).toBe('http://[::1]:7890');
    expect(fake.command).toHaveBeenLastCalledWith('/usr/bin/codesign', [
        '--verify',
        expect.stringContaining('anchor apple generic'),
        processInfo.slice(2)
    ]);
});

it('相同端口的其他程序、重复监听和无效签名都不能触发代理', async () => {
    for (const line of [listener.replace('com.nebula.clas', 'other'), listener + '\n' + listener]) {
        fake.command.mockReturnValueOnce(line);
        expect(await detectFakeIpProxy(target)).toBeUndefined();
    }
    fake.command
        .mockReturnValueOnce(listener)
        .mockReturnValueOnce(processInfo)
        .mockReturnValueOnce(new Error('invalid signature'));
    expect(await detectFakeIpProxy(target)).toBeUndefined();
    expect(fake.command).toHaveBeenCalledTimes(5);
});

it('普通私网、隧道地址、DNS 不一致或探测域名未被合成都拒绝', async () => {
    for (const address of ['192.168.1.2', '172.19.0.1', '172.19.0.2', '169.254.169.254', '172.20.1.1'])
        expect(await detectFakeIpProxy(address)).toBeUndefined();
    fake.lookup.mockRejectedValueOnce(new Error('NXDOMAIN'));
    expect(await detectFakeIpProxy(target)).toBeUndefined();
    expect(fake.command).not.toHaveBeenCalled();
});

it('监听归属不能跨进程继承，空表和非监听连接都拒绝', async () => {
    for (const line of [
        '',
        listener.replace('Listen', 'Established'),
        listener.replace('tcp6', 'other.4321,,\ntcp6'),
        listener.replace('tcp6', 'tcp4')
    ]) {
        fake.command.mockReturnValueOnce(line);
        expect(await detectFakeIpProxy(target)).toBeUndefined();
    }
    expect(fake.command).toHaveBeenCalledTimes(4);
});
