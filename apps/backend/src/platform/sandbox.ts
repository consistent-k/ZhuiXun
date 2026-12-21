import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

// 仅供后端执行器使用，HTTP 请求不能指定沙盒策略。
export interface SandboxPolicy {
    mode: 'host' | 'workspace' | 'readonly';
    network: 'allow' | 'ask' | 'deny';
}
export const workspacePolicy: SandboxPolicy = Object.freeze({ mode: 'workspace', network: 'ask' });
export const hostPolicy: SandboxPolicy = Object.freeze({ mode: 'host', network: 'allow' });

const executable = '/usr/bin/sandbox-exec';
// Seatbelt 的正则与 JS 不同，忽略大小写须显式展开字符，避免两套规则漂移。
const protectedNames = 'git|ssh|zhuixun|aws|gnupg|env([.][^/]*)?|npmrc|netrc|gitconfig|config|kube|docker|credentials';
const sensitive = new RegExp('(^|/)[.](' + protectedNames + ')(/|$)', 'i');
const seatbeltNames = protectedNames.replace(/[a-z]/g, (c) => '[' + c + c.toUpperCase() + ']');
const system = ['/bin', '/usr/bin', '/usr/lib', '/usr/share', '/System/Library'];
const inside = (root: string, target: string) => target === root || target.startsWith(root + path.sep);

export function commandEnv(tmp?: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    // 不把设置中的密钥、SSH 代理、运行时注入变量传入工具子进程。
    const allowed =
        /^(PATH|HOME|LANG|LC_ALL|LC_CTYPE|TZ|TMPDIR|TMP|TEMP|SystemRoot|windir|ComSpec|PATHEXT|USERPROFILE|ProgramFiles|ProgramFiles\(x86\)|LOCALAPPDATA|APPDATA)$/i;
    for (const [key, value] of Object.entries(process.env)) if (allowed.test(key)) env[key] = value;
    if (tmp)
        return {
            PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
            LANG: 'en_US.UTF-8',
            HOME: tmp,
            TMPDIR: tmp,
            TMP: tmp,
            TEMP: tmp
        };
    return env;
}

export async function privateDirectory(dir: string) {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await fs.lstat(dir);
    if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid()))
        throw Error('工作区目录身份异常，已停止执行');
    if (st.mode & 0o077) await fs.chmod(dir, 0o700);
    return fs.realpath(dir);
}

export async function createBoundary(policy: SandboxPolicy, cwd: string, tmp: string, additional: string[] = []) {
    if (policy.mode === 'host') throw Error('本机模式不使用工作区边界');
    const roots = await Promise.all(
        [cwd, ...additional, tmp].map(async (d) => {
            if (!path.isAbsolute(d) || !(await fs.lstat(d)).isDirectory()) throw Error('请使用有效的非链接工作目录');
            const r = await fs.realpath(d);
            if (
                r === path.parse(r).root ||
                r === os.homedir() ||
                sensitive.test(r.split(path.sep).join('/')) ||
                system.some((s) => inside(s, r)) ||
                [
                    '/Users',
                    '/private',
                    '/private/tmp',
                    '/private/var',
                    '/Volumes',
                    '/Library',
                    '/Applications',
                    '/usr',
                    '/etc',
                    '/private/etc'
                ].includes(r)
            )
                throw Error('请使用范围更小的工作目录');
            return r;
        })
    );
    const scratch = roots.at(-1)!;
    const writable = policy.mode === 'workspace' ? [roots[0]!, scratch] : [scratch];
    // 目录通过 Seatbelt 参数传递，绝不把用户路径拼入策略代码。
    const params = roots.flatMap((root, i) => ['-D', 'ROOT' + i + '=' + root]);
    const paths = roots.map((_, i) => '(subpath (param "ROOT' + i + '"))');
    const profile = [
        '(version 1)',
        '(deny default)',
        '(import "dyld-support.sb")',
        '(allow process-exec process-fork sysctl-read)',
        '(allow file-read-metadata)',
        '(allow file-read* file-map-executable ' + system.map((d) => '(subpath "' + d + '")').join(' ') + ')',
        '(allow file-read* (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/zero"))',
        '(allow file-write-data (literal "/dev/null"))',
        '(allow file-read* file-map-executable ' + paths.join(' ') + ')',
        '(allow file-write* ' + paths.filter((_, i) => writable.includes(roots[i]!)).join(' ') + ')',
        '(deny file-read* file-write* (regex #"/[.](' + seatbeltNames + ')(/|$)"))',
        policy.network === 'allow'
            ? '(allow network-outbound (remote ip "*:*")) (allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.mDNSResponder"))'
            : ''
    ].join('\n');
    return {
        policy,
        scratch,
        roots,
        command(command: string) {
            if (process.platform !== 'darwin') throw Error('当前环境无法启用 macOS 沙盒');
            return {
                bin: executable,
                args: [
                    ...params,
                    '-p',
                    profile,
                    '/bin/bash',
                    '--noprofile',
                    '--norc',
                    '-c',
                    // 限制单个进程的 CPU 秒数和文件大小，避免失控命令无限占用资源。
                    'ulimit -c 0 && ulimit -t 120 && ulimit -f 524288 || exit 125; ' + command
                ],
                env: commandEnv(scratch)
            };
        },
        async check(file: string, write = false) {
            const target = path.resolve(cwd, file);
            if (
                process.platform === 'win32' &&
                path
                    .relative(cwd, target)
                    .split(path.sep)
                    .some((part) => part.includes(':') || (/[. ]$/.test(part) && part !== '..'))
            )
                throw Error('沙盒拒绝不明确的 Windows 路径');
            const requested = [cwd, ...additional, tmp];
            const idx = requested.findIndex((d) => inside(d, target));
            if (idx < 0) throw Error('沙盒拒绝访问工作区外的路径');
            const canonical = path.join(roots[idx]!, path.relative(requested[idx]!, target));
            if (
                sensitive.test(canonical.split(path.sep).join('/')) ||
                (write && !writable.some((r) => inside(r, canonical)))
            )
                throw Error('沙盒拒绝访问敏感文件或写入只读目录');
            // realpath 遇到悬空链接会抛 ENOENT。逐级检查，不能把悬空链接当成新文件。
            let current = requested[idx]!;
            if ((await fs.realpath(current)) !== roots[idx]) throw Error('工作区已变化，请重新打开会话');
            for (const part of path.relative(current, target).split(path.sep).filter(Boolean)) {
                current = path.join(current, part);
                const st = await fs.lstat(current).catch((e: NodeJS.ErrnoException) => {
                    if (e.code !== 'ENOENT') throw e;
                });
                if (!st) break;
                if (st.isSymbolicLink() || (!st.isDirectory() && (!st.isFile() || st.nlink > 1)))
                    throw Error('沙盒拒绝访问链接或特殊文件');
            }
        }
    };
}
export type Boundary = Awaited<ReturnType<typeof createBoundary>>;

let probe: Promise<string | undefined> | undefined;
export function sandboxProblem() {
    return (probe ??= (async () => {
        if (process.platform !== 'darwin') return '此平台暂不支持系统沙盒';
        try {
            const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zx-probe-'));
            try {
                const boundary = await createBoundary({ mode: 'readonly', network: 'deny' }, dir, dir);
                const cmd = boundary.command('printf ok > probe && /bin/cat probe');
                const result = await promisify(execFile)(cmd.bin, cmd.args, { env: cmd.env, cwd: dir, timeout: 3000 });
                if (result.stdout === 'ok') return undefined;
            } finally {
                await fs.rm(dir, { recursive: true, force: true });
            }
        } catch {
            /* 能力探测失败不得回退到本机 */
        }
        return 'macOS 沙盒自检失败，请检查系统兼容性并重启应用';
    })());
}
