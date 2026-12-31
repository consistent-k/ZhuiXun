import { defineConfig } from 'vitepress';
const base = '/ZhuiXun/';
const repo = 'https://github.com/consistent-k/ZhuiXun';
export default defineConfig({
    srcDir: '.generated',
    base,
    lang: 'zh-CN',
    title: '追寻',
    description:
        '追寻是一款可接入多种模型的桌面 AI 助理。用项目管理资料，让多个智能体分工协作，在对话中预览和修改文件。',
    head: [
        // 部分图标抓取服务只识别传统 ICO，路径必须包含 GitHub Pages 的项目目录。
        ['link', { rel: 'icon', type: 'image/x-icon', href: base + 'favicon.ico' }],
        ['link', { rel: 'icon', type: 'image/png', href: base + 'icon.png' }],
        ['link', { rel: 'icon', type: 'image/svg+xml', href: base + 'favicon.svg' }],
        ['link', { rel: 'apple-touch-icon', href: base + 'icon.png' }],
        ['meta', { property: 'og:image', content: 'https://consistent-k.github.io' + base + 'images/home.png' }],
        ['meta', { name: 'theme-color', content: '#faf9f4' }]
    ],
    themeConfig: {
        logo: '/favicon.svg',
        nav: [
            { text: '首页', link: '/' },
            { text: '使用指南', link: '/features' },
            { text: '下载', link: '/#download' }
        ],
        socialLinks: [{ icon: 'github', link: repo }],
        sidebar: [
            {
                text: '开始使用',
                items: [
                    { text: '安装与模型配置', link: '/getting-started' },
                    { text: '项目、对话与任务', link: '/features' }
                ]
            },
            {
                text: '进阶指南',
                items: [
                    { text: '技能与连接器', link: '/skills' },
                    { text: '权限与安全', link: '/permissions' },
                    { text: '开发与打包', link: '/development' },
                    { text: '故障排查', link: '/troubleshooting' }
                ]
            }
        ],
        outline: { label: '本页目录', level: [2, 3] },
        docFooter: { prev: '上一篇', next: '下一篇' },
        sidebarMenuLabel: '目录',
        returnToTopLabel: '回到顶部',
        darkModeSwitchLabel: '外观',
        search: {
            provider: 'local',
            options: {
                locales: {
                    root: {
                        translations: {
                            button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档' },
                            modal: {
                                noResultsText: '没有找到相关内容',
                                resetButtonTitle: '清空搜索',
                                footer: { selectText: '选择', navigateText: '切换', closeText: '关闭' }
                            }
                        }
                    }
                }
            }
        }
    }
});
