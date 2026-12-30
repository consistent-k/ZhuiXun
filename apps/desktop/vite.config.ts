import { fileURLToPath, URL } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig, type Connect } from 'vite';
import electron from 'vite-plugin-electron/simple';

import { resolveMacDevLauncher } from './electron/dev-mac-app.ts';
import { previewHeaders } from './electron/preview-policy.ts';
import { DEFAULT_THEME_ID, getTheme, themes } from './src/theme/themes';
import { rounded, spacing, typography } from './src/theme/tokens';

// vite 统一管理三端：renderer(React) + Electron main + preload。
// dev 下 vite-plugin-electron 自动构建 main/preload 并拉起 Electron、改动即重启；
// build 下产出 dist/(renderer) 与 dist-electron/(main.mjs + preload.cjs)。
//
// WEB_ONLY=1 时不挂 electron 插件：仅跑纯 web(浏览器)渲染进程，不拉起 Electron 窗口。
// 配合独立后端(pnpm dev:backend 的 127.0.0.1:31001)，用浏览器打开 http://localhost:8080 调试。
const webOnly = !!process.env.WEB_ONLY;

const palettes = Object.fromEntries(Object.values(themes).map(({ id, palette, isDark }) => [id, { palette, isDark }]));

const initialThemeScript = `
    try {
        const themes = ${JSON.stringify(palettes)};
        const saved = JSON.parse(localStorage.getItem('zhuixun-settings'))?.state?.theme;
        const theme = themes[Object.hasOwn(themes, saved) ? saved : ${JSON.stringify(DEFAULT_THEME_ID)}];
        const root = document.documentElement;
        for (const [key, value] of Object.entries(theme.palette)) root.style.setProperty('--color-' + key, value);
        root.style.backgroundColor = theme.palette.canvas;
        root.style.colorScheme = theme.isDark ? 'dark' : 'light';
    } catch { /* 损坏偏好沿用生成的默认 CSS。 */ }
`;

function previewMiddleware({ middlewares }: { middlewares: Connect.Server }) {
    middlewares.use('/preview-host.html', (_request, response, next) => {
        for (const [key, value] of Object.entries(previewHeaders)) response.setHeader(key, value);
        next();
    });
}

export default defineConfig({
    plugins: [
        react(),
        { name: 'preview-headers', configureServer: previewMiddleware, configurePreviewServer: previewMiddleware },
        {
            name: 'initial-theme',
            // 生产环境首屏主题仍同步执行，通过独立同源资源加载，无需放开内联脚本。
            generateBundle() {
                this.emitFile({ type: 'asset', fileName: 'initial-theme.js', source: initialThemeScript });
            },
            transformIndexHtml(_html, ctx) {
                // 首屏和运行时从同一注册表生成，避免 CSS/HTML 手写调色板随主题演进漂移。
                const fallback = getTheme(DEFAULT_THEME_ID);
                const variables = {
                    ...Object.fromEntries(
                        Object.entries(fallback.palette).map(([key, value]) => [`--color-${key}`, value])
                    ),
                    ...Object.fromEntries(
                        Object.entries(spacing).map(([key, value]) => [`--spacing-${key}`, `${value}px`])
                    ),
                    ...Object.fromEntries(
                        Object.entries(rounded).map(([key, value]) => [`--radius-${key}`, `${value}px`])
                    ),
                    '--font-display': typography['display-xl'].fontFamily,
                    '--font-body': typography['body-md'].fontFamily,
                    '--font-code': typography.code.fontFamily
                };
                const declarations = Object.entries(variables)
                    .map(([key, value]) => `${key}:${value};`)
                    .join('');
                return [
                    {
                        tag: 'style',
                        attrs: { id: 'initial-theme' },
                        children: `:root{${declarations}background-color:${fallback.palette.canvas};color-scheme:${fallback.isDark ? 'dark' : 'light'};}`,
                        injectTo: 'head'
                    },
                    {
                        tag: 'script',
                        ...(ctx.bundle ? { attrs: { src: './initial-theme.js' } } : { children: initialThemeScript }),
                        injectTo: 'head'
                    }
                ];
            }
        },
        ...(webOnly
            ? []
            : [
                  electron({
                      main: {
                          entry: 'electron/main.ts',
                          ...(process.platform === 'darwin'
                              ? {
                                    onstart: async ({ startup }) => {
                                        await startup(undefined, undefined, await resolveMacDevLauncher());
                                    }
                                }
                              : {}),
                          vite: {
                              build: {
                                  rolldownOptions: {
                                      // ESM 主进程：main.ts 用 import.meta.url 并 dynamic import 后端 ESM 产物。
                                      // 产物名由插件定为 dist-electron/main.js（type:module 下即 ESM）。
                                      output: { format: 'es' }
                                  }
                              }
                          }
                      },
                      preload: {
                          input: 'electron/preload.ts',
                          vite: {
                              build: {
                                  rolldownOptions: {
                                      // sandbox:true 下 preload 必须是 CJS。
                                      output: { format: 'cjs', entryFileNames: 'preload.cjs' }
                                  }
                              }
                          }
                      }
                  })
              ])
    ],
    resolve: {
        alias: {
            '@': fileURLToPath(new URL('./src', import.meta.url))
        }
    },
    server: {
        port: 8080,
        strictPort: true
    }
});
