import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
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
const protectedNames =
    '[.](git|ssh|zhuixun|aws|gnupg|env([.][^/]*)?|envrc|npmrc|netrc|gitconfig|git-credentials|config|kube|docker|credentials|pypirc|bashrc|zshrc|azure|password-store|vault-token)|id_[^/]*|[^/]*[.](pem|key)|credentials[^/]*';
const sensitive = new RegExp('(^|/)(' + protectedNames + ')(/|$)', 'i');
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

export async function createBoundary(
    policy: SandboxPolicy,
    cwd: string,
    tmp: string,
    additional: string[] = [],
    warnings?: string[]
) {
    if (policy.mode === 'host') throw Error('本机模式不使用工作区边界');
    if (policy.network === 'allow') throw Error('隔离命令不支持开放网络');
    const requested = [cwd, ...additional, tmp];
    const roots = await Promise.all(
        requested.map(async (d) => {
            if (!path.isAbsolute(d) || sensitive.test(d.split(path.sep).join('/')) || !(await fs.stat(d)).isDirectory())
                throw Error('请使用有效的工作目录');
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
    // 仅合并同权限的只读根；与可写目录相交时不能擅自扩大权限。
    for (let i = roots.length - 2; i > 0; i--) {
        if (
            roots.some(
                (r, j) =>
                    j !== i &&
                    j < roots.length - 1 &&
                    (j > 0 || policy.mode === 'readonly') &&
                    inside(r, roots[i]) &&
                    (r !== roots[i] || j < i)
            )
        ) {
            roots.splice(i, 1);
            requested.splice(i, 1);
            warnings?.push('已合并重复或被包含的只读附加目录');
        }
    }
    const aliases = [...requested.map((dir) => path.resolve(dir)), ...roots];
    const scratch = roots.at(-1)!;
    // 默认会话的主目录与临时目录相同，此时只读必须优先。其他交叠无法安全表达，拒绝装配。
    const last = roots.length - 1;
    for (let i = 0; i < last; i++) {
        for (let j = i + 1; j <= last; j++) {
            const a = roots[i]!,
                other = roots[j]!;
            if (i === 0 && j === last && a === other) continue;
            if (inside(a, other) || inside(other, a)) throw Error('工作区、附加目录和临时目录不能互相包含');
        }
    }
    const writable = (i: number) => (i === 0 ? policy.mode === 'workspace' : i === last && scratch !== roots[0]);
    // 目录通过 Seatbelt 参数传递，绝不把用户路径拼入策略代码。
    const params = roots.flatMap((root, i) => ['-D', 'ROOT' + i + '=' + root]);
    const paths = roots.map((_, i) => '(subpath (param "ROOT' + i + '"))');
    const writes = paths.filter((_, i) => writable(i));
    const profile = [
        '(version 1)',
        '(deny default)',
        '(import "dyld-support.sb")',
        '(allow process-exec process-fork sysctl-read)',
        '(allow file-read-metadata (literal "/") (literal "/dev") (literal "/usr") (literal "/System") (literal "/var") (literal "/tmp") (literal "/etc"))',
        '(allow file-read* file-map-executable ' + system.map((d) => '(subpath "' + d + '")').join(' ') + ')',
        '(allow file-read* (literal "/dev/null") (literal "/dev/urandom") (literal "/dev/random") (literal "/dev/zero"))',
        '(allow file-write-data (literal "/dev/null"))',
        '(allow file-read* file-map-executable ' + paths.join(' ') + ')',
        writes.length ? '(allow file-write* ' + writes.join(' ') + ')' : '',
        '(deny file-read* file-write* (regex #"/(' + seatbeltNames + ')(/|$)"))'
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
            // 仅接受已登记根的别名，大小写差异也须由文件系统确认，不能直接按小写授权。
            let match = aliases.findIndex((d) => inside(d, target));
            if (match < 0) match = aliases.findIndex((d) => inside(d.toLowerCase(), target.toLowerCase()));
            const prefix = aliases[match];
            if (!prefix) throw Error('沙盒拒绝访问工作区外的路径');
            const idx = match % roots.length;
            let current = target.slice(0, prefix.length);
            if (!inside(current, target) || (await fs.realpath(current)) !== roots[idx])
                throw Error('工作区已变化，请重新打开会话');
            const canonical = path.join(roots[idx]!, path.relative(current, target));
            if (sensitive.test(canonical.split(path.sep).join('/')) || (write && !writable(idx)))
                throw Error('沙盒拒绝访问敏感文件或写入只读目录');
            // realpath 遇到悬空链接会抛 ENOENT。逐级检查，不能把悬空链接当成新文件。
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

// 打开时不截断，复核句柄身份和目录边界后才修改该句柄。禁止跟随末端链接。
export async function writeChecked(
    boundary: Pick<Boundary, 'check'> & { createOnly?: boolean },
    target: string,
    content: string | Buffer,
    create: boolean
) {
    await boundary.check(target, true);
    const flags = constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
    let created = false;
    const createNew = async () => {
        await boundary.check(target, true);
        const fresh = await fs.open(target, flags | constants.O_CREAT | constants.O_EXCL, 0o600);
        created = true;
        return fresh;
    };
    // 检查点前不存在的文件只能独占创建，不能覆盖期间新出现的文件。
    const handle =
        create && boundary.createOnly
            ? await createNew()
            : await fs.open(target, flags).catch(async (error: NodeJS.ErrnoException) => {
                  if (!create || error.code !== 'ENOENT' || boundary.createOnly === false) throw error;
                  return createNew();
              });
    try {
        await boundary.check(target, true);
        const current = await fs.lstat(target);
        const opened = await handle.stat();
        if (!opened.isFile() || opened.nlink !== 1 || current.dev !== opened.dev || current.ino !== opened.ino)
            throw Error('写入前文件身份已变化');
        created = false;
        await handle.truncate(0);
        await handle.writeFile(content);
    } catch (err) {
        // 只清理本次独占创建且尚未写入的空文件。先解析真实父目录，避免再次经原链接删除其他文件。
        if (created) {
            await (async () => {
                const opened = await handle.stat();
                const actual = path.join(await fs.realpath(path.dirname(target)), path.basename(target));
                const current = await fs.lstat(actual);
                if (
                    current.isFile() &&
                    current.nlink === 1 &&
                    current.size === 0 &&
                    current.dev === opened.dev &&
                    current.ino === opened.ino
                )
                    await fs.unlink(actual);
            })().catch(() => undefined);
        }
        throw err;
    } finally {
        await handle.close();
    }
}

let probe: Promise<string | undefined> | undefined;
export function sandboxProblem() {
    // 共享并发探测，只缓存成功结果。临时故障恢复后下次调用重新探测。
    if (!probe)
        probe = probeSystem().then((reason) => {
            if (reason) probe = undefined;
            return reason;
        });
    return probe;
}

async function probeSystem() {
    if (process.platform !== 'darwin') return '此平台暂不支持系统沙盒';
    try {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zx-probe-'));
        try {
            const work = path.join(dir, 'work');
            await fs.mkdir(work);
            await fs.writeFile(path.join(dir, 'outside'), 'test');
            await fs.writeFile(path.join(work, '.envrc'), 'test');
            const boundary = await createBoundary(workspacePolicy, work, work);
            const cmd = boundary.command(
                'printf ok > probe && /bin/cat probe && ! /bin/cat ../outside && ! /bin/cat .envrc'
            );
            const result = await promisify(execFile)(cmd.bin, cmd.args, { env: cmd.env, cwd: work, timeout: 3000 });
            if (result.stdout === 'ok') return undefined;
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    } catch {
        /* 能力探测失败不得回退到本机 */
    }
    return 'macOS 沙盒自检失败，请检查系统兼容性后重试';
}
