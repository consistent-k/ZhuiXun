type ReleaseAsset = { name: string; state: string; browser_download_url: string };
type GitHubRelease = {
    tag_name: string;
    html_url: string;
    draft: boolean;
    prerelease: boolean;
    assets: ReleaseAsset[];
};

type ReleaseData = {
    version: string;
    url: string;
    downloads: { platform: string; kind: string; url: string }[];
};

export declare const data: ReleaseData;

const repo = 'https://github.com/consistent-k/ZhuiXun';

export default {
    async load(): Promise<ReleaseData> {
        const response = await fetch('https://api.github.com/repos/consistent-k/ZhuiXun/releases/latest', {
            headers: {
                Accept: 'application/vnd.github+json',
                ...(process.env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN } : {})
            },
            signal: AbortSignal.timeout(15000)
        });
        if (!response.ok) {
            throw new Error('Failed to load latest GitHub Release: HTTP ' + response.status);
        }
        const release = (await response.json()) as GitHubRelease;
        const tag = release.tag_name;
        if (
            !/^v\d+\.\d+\.\d+$/.test(tag) ||
            release.draft ||
            release.prerelease ||
            release.html_url !== repo + '/releases/tag/' + tag ||
            !Array.isArray(release.assets)
        ) {
            throw new Error('Invalid stable GitHub Release');
        }
        const version = tag.slice(1);
        const downloadUrl = (name: string) => {
            const asset = release.assets.find((entry) => entry.name === name && entry.state === 'uploaded');
            // 缺失附件时阻止发布，保留当前可用官网，而不是生成会 404 的链接。
            if (!asset || asset.browser_download_url !== repo + '/releases/download/' + tag + '/' + name) {
                throw new Error('Missing or invalid release asset: ' + name);
            }
            return asset.browser_download_url;
        };
        return {
            version,
            url: release.html_url,
            downloads: [
                { platform: 'macOS', kind: 'Apple 芯片 · DMG', url: downloadUrl('ZhuiXun-' + version + '-arm64.dmg') },
                {
                    platform: 'Windows',
                    kind: 'x64 安装版 · EXE',
                    url: downloadUrl('ZhuiXun-Setup-' + version + '.exe')
                },
                {
                    platform: 'Windows',
                    kind: 'x64 免安装版 · EXE',
                    url: downloadUrl('ZhuiXun-' + version + '-portable.exe')
                }
            ]
        };
    }
};
