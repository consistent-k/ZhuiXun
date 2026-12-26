import { execFile } from 'node:child_process';
import { getServers, lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { promisify } from 'node:util';

const run = promisify(execFile);
const extension = 'com.nebula.clashmi.clashmiServiceSE';
const requirement = `anchor apple generic and identifier "${extension}" and certificate leaf[subject.OU] = "TNPM9PFX3W"`;

// Electron 下 netstat 可能成功退出却返回空表。nettop 的单次 CSV 快照按进程分组，
// 只取唯一的 IPv6 监听者，不能把其他进程的套接字或已建立的连接当成代理。
function listenerPid(snapshot: string): string | undefined {
    let owner: string | undefined;
    let listener: string | undefined;
    for (const line of snapshot.split(/\r?\n/)) {
        if (!/^tcp[46] /.test(line)) {
            owner = line.match(/^com\.nebula\.clas\w*\.(\d+),,+$/)?.[1];
            continue;
        }
        if (!/^tcp6 (?:\*|::1|\[::1\])\.7890<->\*\.\*,Listen,/.test(line)) continue;
        if (!owner || listener) return;
        listener = owner;
    }
    return listener;
}

// 只识别已核实的 macOS 系统扩展。单凭端口号或进程名不能把用户的访问目标交给本机服务。
async function verifiedListener(signal?: AbortSignal) {
    const options = { timeout: 1500, signal, maxBuffer: 4 * 1024 * 1024 };
    const { stdout } = await run('/usr/bin/nettop', ['-n', '-m', 'tcp', '-L', '1', '-J', 'state'], options);
    const pid = listenerPid(stdout);
    if (!pid) return false;
    const processInfo = await run('/bin/ps', ['-p', pid, '-o', 'uid=,comm='], options);
    const path = processInfo.stdout.trim().match(/^0\s+(\/Library\/SystemExtensions\/[\da-f-]+\/\S+)$/i)?.[1];
    if (!path?.endsWith('/' + extension + '.systemextension/Contents/MacOS/' + extension)) return false;
    await run('/usr/bin/codesign', ['--verify', '-R=' + requirement, path], options);
    return true;
}

export async function detectFakeIpProxy(address: string, signal?: AbortSignal): Promise<string | undefined> {
    if (
        process.platform !== 'darwin' ||
        !isIPv4(address) ||
        !/^((172\.(1[6-9]|2\d|3[01]))|(198\.1[89]))\./.test(address)
    )
        return;
    try {
        // 合成地址必须与活动隧道和其 DNS 同段；保留域名也被合成才考虑代理，绝不直连该私有地址。
        const prefix = address.split('.').slice(0, 2).join('.') + '.';
        const servers = getServers();
        if (
            servers.length !== 1 ||
            servers[0] !== prefix + '0.2' ||
            address === servers[0] ||
            address === prefix + '0.1'
        )
            return;
        if (
            !Object.entries(networkInterfaces()).some(
                ([name, items]) => /^utun\d+$/.test(name) && items?.some((i) => i.address === prefix + '0.1')
            )
        )
            return;
        const probe = await lookup('webfetch-check.invalid', { all: true });
        if (probe.length !== 1 || !probe[0].address.startsWith(prefix) || probe[0].address === address) return;
        if (await verifiedListener(signal)) return 'http://[::1]:7890';
    } catch {
        // 无法确认身份或系统不支持探测时保留原来的非公网拦截。
        signal?.throwIfAborted();
    }
}
