import fs from 'node:fs/promises';
import path from 'node:path';

/** 列出技能根目录下真实文件的相对路径，允许技能根本身是已解析的目录软链。 */
export async function listResourceFilePaths(root: string): Promise<string[]> {
    const files: string[] = [];
    const directories = [''];
    for (const directory of directories) {
        const entries = await fs.readdir(path.join(root, directory), { withFileTypes: true });
        for (const entry of entries) {
            const relativePath = path.join(directory, entry.name);
            // Node 26 的递归 readdir 会进入目录软链，返回后再过滤 Dirent 已经太晚。
            if (entry.isSymbolicLink()) continue;
            if (entry.isDirectory()) directories.push(relativePath);
            if (entry.isFile()) files.push(relativePath);
        }
    }
    return files;
}
