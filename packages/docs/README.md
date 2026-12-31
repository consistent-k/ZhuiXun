# 追寻官网

[官网](https://consistent-k.github.io/ZhuiXun/) 使用 VitePress 构建。站点包为 `@zhuixun/docs`，与其他工作区包共用根目录的 `pnpm-lock.yaml`。

## 本地开发

从仓库根目录运行。只开发官网时可以仅安装文档包的依赖。

```sh
pnpm --filter @zhuixun/docs install --frozen-lockfile --ignore-scripts
pnpm docs:dev
```

运行 `pnpm docs:build` 构建生产版本，再用 `pnpm docs:preview` 预览。访问终端输出地址下的 `/ZhuiXun/`。

首页在 `.vitepress/theme/Landing.vue`。发布桌面新版本后，先核对 Releases 附件名称，再更新组件里的 `version`。山景由 `landscape.mjs` 生成。启动和构建时，`prepare.mjs` 从仓库复制六篇公开指南、演示图和桌面图标。修改这些文件后请重新启动。请勿直接编辑 `.generated`。

## 发布

将站点、公开指南或相关构建配置的改动合入 `main` 后，[Deploy docs](https://github.com/consistent-k/ZhuiXun/actions/workflows/deploy-docs.yml) 会构建并直接向 GitHub Pages 发布 `.vitepress/dist`。需要重新部署时，可在该工作流中选择 `main` 并手动运行。仓库的 Pages 发布源应为 GitHub Actions。
