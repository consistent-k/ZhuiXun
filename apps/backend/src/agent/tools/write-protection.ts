import os from 'node:os';
import path from 'node:path';

/**
 * 受保护写入路径判定：即使在自动放行/危险模式下，也拒绝写入升权敏感位置——
 * 任何 `.git` / `.ssh` 目录内部（含 git hooks/config）、用户 `~/.ssh`、应用自身数据目录 `~/.zhuixun`。
 * 防「拿到可写权限 → 改 git hook / 写 SSH / 篡改应用配置」的越权。
 */
export function isProtectedWrite(target: string): boolean {
    const resolved = path.resolve(target);
    const segs = resolved.split(path.sep);
    if (segs.includes('.git') || segs.includes('.ssh')) return true;
    const home = os.homedir();
    const deny = [path.join(home, '.zhuixun'), path.join(home, '.ssh')];
    return deny.some((d) => resolved === d || resolved.startsWith(d + path.sep));
}
