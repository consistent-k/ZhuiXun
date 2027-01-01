import assert from 'node:assert/strict';
import { test } from 'node:test';
import loader from '../.vitepress/theme/latest-release.data.ts';

const repo = 'https://github.com/consistent-k/ZhuiXun';

function release(version) {
    const tag = 'v' + version;
    return {
        tag_name: tag,
        html_url: repo + '/releases/tag/' + tag,
        draft: false,
        prerelease: false,
        assets: [
            'ZhuiXun-' + version + '-arm64.dmg',
            'ZhuiXun-Setup-' + version + '.exe',
            'ZhuiXun-' + version + '-portable.exe'
        ].map((name) => ({
            name,
            state: 'uploaded',
            browser_download_url: repo + '/releases/download/' + tag + '/' + name
        }))
    };
}

function mockRelease(t, body, status = 200) {
    t.mock.method(globalThis, 'fetch', async (url) => {
        assert.equal(url, 'https://api.github.com/repos/consistent-k/ZhuiXun/releases/latest');
        return new Response(JSON.stringify(body), { status });
    });
}

test('首页的版本、发布页和三个下载地址随正式 Release 一起更新', async (t) => {
    const current = release('9.12.3');
    mockRelease(t, current);
    const data = await loader.load();
    assert.equal(data.version, '9.12.3');
    assert.equal(data.url, current.html_url);
    assert.deepEqual(
        data.downloads.map(({ url }) => url),
        current.assets.map((asset) => asset.browser_download_url)
    );
});

test('拒绝草稿与预发布', async (t) => {
    for (const flag of ['draft', 'prerelease']) {
        await t.test(flag, async (subtest) => {
            mockRelease(subtest, { ...release('2.4.0'), [flag]: true });
            await assert.rejects(loader.load(), /Invalid stable GitHub Release/);
        });
    }
});

test('缺少安装包或链接不正确时禁止部署', async (t) => {
    await t.test('missing', async (subtest) => {
        const current = release('2.4.0');
        current.assets.pop();
        mockRelease(subtest, current);
        await assert.rejects(loader.load(), /Missing or invalid release asset/);
    });
    await t.test('incorrect URL', async (subtest) => {
        const current = release('2.4.0');
        current.assets[0].browser_download_url = repo + '/releases/download/v2.3.0/wrong.dmg';
        mockRelease(subtest, current);
        await assert.rejects(loader.load(), /Missing or invalid release asset/);
    });
});

test('GitHub API 失败时禁止生成版本不一致的官网', async (t) => {
    mockRelease(t, {}, 503);
    await assert.rejects(loader.load(), /HTTP 503/);
});
