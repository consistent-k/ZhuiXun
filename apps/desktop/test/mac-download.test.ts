import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it, expect, vi, afterEach, beforeEach } from 'vitest';

import { downloadDmg, macAsset, verifyDmg } from '../electron/mac-download';

const feed = { provider: 'github', owner: 'example', repo: 'app' } as const;
const file = { url: 'ZhuiXun-2.0.1-arm64.dmg', size: 4, sha512: createHash('sha512').update('test').digest('base64') };
const info = { version: '2.0.1', files: [{ ...file, url: 'app.zip' }, file] };
const asset = macAsset(info, feed, 'arm64')!;
let root: string;
beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'zx-update-'));
});
afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});
function response(body: string) {
    const r = new Response(body);
    // Electron 45 的 net.fetch 成功时 response.url 也可能为空。
    return r;
}
it('selects the exact architecture DMG from the built-in release only', () => {
    expect(asset.url).toBe('https://github.com/example/app/releases/download/v2.0.1/' + file.url);
    expect(macAsset(info, feed, 'x64')).toBeUndefined();
    expect(
        macAsset({ ...info, files: [{ ...file, url: 'https://example.com/' + file.url }] }, feed, 'arm64')
    ).toBeUndefined();
    expect(macAsset({ ...info, files: [{ ...file, sha512: '' }] }, feed, 'arm64')).toBeUndefined();
});
it.each(['bad', 'fake', 'oversize'])('cleans invalid payload %s', async (body) => {
    await expect(
        downloadDmg(asset, root, new AbortController().signal, vi.fn(), async () => response(body))
    ).rejects.toThrow(/安装包/);
    expect(await readdir(root)).toEqual([]);
});
it('aborts during progress without publishing the installer', async () => {
    const ctrl = new AbortController();
    const progress = vi.fn(() => ctrl.abort());
    await expect(downloadDmg(asset, root, ctrl.signal, progress, async () => response('test'))).rejects.toThrow();
    expect(progress).toHaveBeenCalledWith(4, expect.any(Number));
    expect(await readdir(root)).toEqual([]);
});
it('detects a replaced file before opening', async () => {
    const path = join(root, asset.name);
    await writeFile(path, 'test');
    await verifyDmg(path, asset);
    await writeFile(path, 'fake');
    await expect(verifyDmg(path, asset)).rejects.toThrow('校验失败');
});
