import os from 'node:os';
import path from 'node:path';

// path.resolve 不展开用户主目录。仅识别独立的 ~ 路径段，拒绝把 ~user 误当作当前用户。
export function expandHome(file: string) {
    if (file === '~') return os.homedir();
    if (file.startsWith('~/') || (process.platform === 'win32' && file.startsWith('~\\')))
        return path.join(os.homedir(), file.slice(2));
    return file;
}
export function filePathOf(cwd: string, file: string) {
    return path.resolve(cwd, expandHome(file));
}
export function expandToolPath(name: string, input: unknown) {
    if (name === 'apply_proposal') name = 'Edit';
    if (!['Edit', 'Read', 'Write', 'Grep', 'Glob', 'LS'].includes(name) || !input || typeof input !== 'object')
        return input;
    const key = name === 'Edit' ? 'file_path' : 'path';
    const value = (input as Record<string, unknown>)[key];
    if (typeof value !== 'string' || !value.startsWith('~')) return input;
    return { ...input, [key]: expandHome(value) };
}
