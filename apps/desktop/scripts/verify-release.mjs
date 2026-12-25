// 手动试包与标签发版执行同一检查，防止只生成部分附件时仍上传成功。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { parse } = createRequire(new URL('../../backend/package.json', import.meta.url))('yaml');
const { version } = createRequire(import.meta.url)('../package.json');
const target = process.argv[2];
assert.ok(['macos-arm64', 'windows-x64'].includes(target), '请指定 macos-arm64 或 windows-x64');
const mac = target === 'macos-arm64';
const dir = fileURLToPath(new URL('../release/', import.meta.url));
const resources = mac ? 'mac-arm64/追寻.app/Contents/Resources' : 'win-unpacked/resources';
const feed = mac ? 'latest-mac.yml' : 'latest.yml';
const primary = mac ? `ZhuiXun-${version}-arm64.zip` : `ZhuiXun-Setup-${version}.exe`;
const other = mac ? `ZhuiXun-${version}-arm64.dmg` : `ZhuiXun-${version}-portable.exe`;
const assets = [primary, other, primary + '.blockmap', feed];
if (mac) assets.push(other + '.blockmap');

for (const name of [
    ...assets,
    ...['app.asar', 'backend/server.js', mac ? 'rg/rg' : 'rg/rg.exe'].map((file) => join(resources, file))
]) {
    const info = await stat(join(dir, name));
    assert.ok(info.isFile() && info.size > 0, `文件为空或无效：${name}`);
}

const metadata = parse(await readFile(join(dir, feed), 'utf8'));
assert.equal(metadata.version, version, feed);
assert.equal(metadata.path, primary, feed);
assert.ok(
    metadata.files.some((file) => file.url === primary),
    `${feed} 缺少 ${primary}`
);
const sums = [];
for (const name of assets) {
    const sha256 = createHash('sha256');
    const sha512 = createHash('sha512');
    for await (const chunk of createReadStream(join(dir, name))) {
        sha256.update(chunk);
        sha512.update(chunk);
    }
    const digest = sha512.digest('base64');
    if (name === primary) assert.equal(metadata.sha512, digest, name);
    for (const file of metadata.files.filter((file) => file.url === name)) {
        assert.equal(file.sha512, digest, name);
    }
    sums.push(sha256.digest('hex') + '  ' + name);
}
for (const file of metadata.files) assert.ok([primary, other].includes(file.url), `意外的更新文件：${file.url}`);
await writeFile(join(dir, `SHA256SUMS-${target}.txt`), sums.join('\n') + '\n');
console.log(`已验证 ${target} v${version}，共 ${assets.length} 个文件`);
