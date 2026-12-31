import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { landscape } from './landscape.mjs';

// 只发布公开指南和演示素材，排除 docs 下的内部设计记录。
const dir = '.generated';
const source = '../..';
const repo = 'https://github.com/consistent-k/ZhuiXun/blob/main/';
mkdirSync(dir + '/public/images', { recursive: true });
for (const name of ['getting-started', 'features', 'skills', 'permissions', 'development', 'troubleshooting']) {
    const page = readFileSync(source + '/docs/' + name + '.md', 'utf8')
        .replace(/^\[返回首页\].*$/m, '')
        .replace(/\| (http:\/\/localhost:[^ ]+) \|/g, '| `$1` |')
        .replaceAll('](../', '](' + repo)
        .replaceAll('](desktop-release.md)', '](' + repo + 'docs/desktop-release.md)')
        .replaceAll('](images/', '](/images/');
    writeFileSync(dir + '/' + name + '.md', page);
}
for (const image of ['home', 'agents', 'workspace', 'models', 'skills', 'tasks', 'dark']) {
    copyFileSync(source + '/docs/images/' + image + '.png', dir + '/public/images/' + image + '.png');
}
copyFileSync(source + '/apps/desktop/public/favicon.svg', dir + '/public/favicon.svg');
copyFileSync(source + '/apps/desktop/build/icon.png', dir + '/public/icon.png');
copyFileSync(source + '/apps/desktop/build/icon.ico', dir + '/public/favicon.ico');
copyFileSync('index.md', dir + '/index.md');
writeFileSync(dir + '/public/hills.svg', landscape());
