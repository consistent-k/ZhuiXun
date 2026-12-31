# 开发与打包

[返回首页](../README.md) · [安装](getting-started.md) · [使用](features.md) · [扩展](skills.md) · [权限](permissions.md) · [开发](development.md) · [排障](troubleshooting.md)

[环境要求](#环境要求) · [快速开始](#快速开始) · [生产构建](#生产构建与打包) · [常用命令](#常用命令) · [服务地址](#服务地址) · [项目结构](#项目结构)

桌面版和 CLI 共用 `~/.zhuixun` 中的设置和会话。

## 环境要求

以下要求适用于从源码开发和打包。

- **Node.js >= 26.15.1**（与根目录 package.json 及 CI 对齐）
- **pnpm >= 12**，仓库固定使用 `pnpm@12.31.0`
- Xcode Command Line Tools（macOS）

## 快速开始

### 1. 安装依赖

```bash
# 在项目根目录执行
pnpm install --frozen-lockfile
```

### 2. 配置模型（可选）

可在启动后通过界面添加模型。需要预置配置时，请参阅[安装与模型配置](getting-started.md)。

### 3. 开发模式

```bash
# 根目录一键起：bundle 后端 → concurrently(后端 bundle:watch + desktop vite，vite 自动拉起 Electron)
pnpm dev  # 等价于 pnpm start
```

> 后端由 Electron 主进程在进程内启动（dev 与 prod 一致）。vite-plugin-electron 负责构建 main/preload 并在改动时重启 Electron，渲染进程走 vite HMR；后端产物由 `bundle:watch` 维护。改后端源码后需重启 `pnpm start`（后端 bundle 与 Electron 进程未做联动热替换）。也可只跑后端做接口调试：`pnpm dev:backend`（tsx watch，端口 31001）。

#### 纯 Web 模式（前后端分离，不启动 Electron）

只想在浏览器里调前端、后端作为独立 HTTP 服务时，分两个终端启动：

```bash
pnpm dev:backend     # 终端 1：standalone 后端（tsx watch，Hono 跑在 127.0.0.1:31001，不碰 Electron）
pnpm dev:web         # 终端 2：纯 web 渲染进程（WEB_ONLY=1，vite 跑在 8080，不拉起 Electron 窗口）
```

然后浏览器打开 `http://localhost:8080`。原理：`WEB_ONLY=1` 时 `apps/desktop/vite.config.ts` 不挂 `vite-plugin-electron`，只跑渲染进程。注意纯 web 下 `window.zhuixun`（`platform` / `getAppVersion`）为 `undefined`——前端仅在极少数非关键处用到，核心功能全走 HTTP，不受影响。

## 生产构建与打包

```bash
pnpm package
```

根脚本依次执行：

- `pnpm --filter @zhuixun/backend bundle`：用 tsup/esbuild 把后端打包为单一 `dist/server.js`（导出 `startServer()`，无需 node_modules）；
- `pnpm --filter @zhuixun/desktop package`：`vite build` 经 **vite-plugin-electron** 产出渲染进程 `dist/` + 主进程 `dist-electron/main.js` + preload `dist-electron/preload.cjs`，再 `electron-builder` 出当前平台安装包（各平台命令见下方「按平台打包」）；
- `electron-builder.yml` 的 `extraResources` 把 `apps/backend/dist` 拷入安装包的 `resources/backend/`。

运行时 Electron 主进程 `app.whenReady` 后 `import` `resources/backend/server.js` 调 `startServer()`，在**进程内**监听 `localhost:31001`；窗口确认退出后在 `will-quit` 优雅关闭（无子进程）。

macOS 关闭主窗口后可从 Dock 恢复，Windows 可从系统托盘恢复。关闭窗口期间会话和后台任务继续运行。macOS 可用菜单「追寻 → 退出追寻」或 `⌘Q` 退出，Windows 可用托盘菜单「退出追寻」。

### 按平台打包

| 命令 | 产物 | 可在哪台机器上执行 |
| --- | --- | --- |
| `pnpm package` | 当前系统对应平台、当前 CPU 架构 | macOS 或 Windows |
| `pnpm package:mac` | macOS `.dmg` + `.zip`（架构同本机，Apple 芯片即 arm64） | 仅 macOS |
| `pnpm package:mac:universal` | macOS 通用包（arm64 + x64 合一，体积约翻倍） | 仅 macOS |
| `pnpm package:win` | Windows x64 NSIS 安装包 `Setup.exe` + 免安装 `portable.exe` | Windows，或 macOS / Linux 交叉 |
| `pnpm package:all` | 同时产出 macOS + Windows | 仅 macOS |

产物统一输出到 `apps/desktop/release/`：

```text
ZhuiXun-<版本>-arm64.dmg / -arm64.zip   # macOS（zip 供 electron-updater 读取）
ZhuiXun-Setup-<版本>.exe                     # Windows 安装版（可选安装目录）
ZhuiXun-<版本>-portable.exe                  # Windows 免安装版
latest.yml / latest-mac.yml                     # 自动更新 feed
mac-arm64/ win-unpacked/                        # 未打包的 app 目录，可直接运行调试
```

需要其他架构/参数时，直接在 `apps/desktop` 下调用 electron-builder（须先在根目录执行过 `pnpm --filter @zhuixun/backend bundle`）：

```bash
cd apps/desktop
pnpm build                                   # 渲染进程 + main + preload
pnpm exec electron-builder --mac --x64       # Intel Mac
pnpm exec electron-builder --win --arm64     # Windows ARM
pnpm exec electron-builder --win nsis        # 只出 NSIS 安装包（不出 portable）
pnpm exec electron-builder --mac --dir       # 只产出未打包目录，最快，用于冒烟验证
```

注意：

- 正式包在对应系统原生构建。打包钩子会复制构建机的 ripgrep，跨系统或跨架构打包可能带入无法运行的文件。首次发布请使用下方双平台工作流。
- 当前 macOS 显式使用 ad-hoc 签名，Windows 未配置发布证书，系统可能显示安全提示。发布前需在测试机上验证实际安装体验。
- **macOS 必须保持 ad-hoc 签名**（`electron-builder.yml` 的 `mac.identity: "-"`）：没有证书时 electron-builder 默认**跳过签名**，产物会保留 Electron 自带的二进制签名（`Identifier=Electron`、`Info.plist=not bound`），macOS 会因此**拒绝应用发送系统通知**（`UNErrorDomain 1`），且 `Notification.isSupported()` 仍为 true、不会报错。`CSC_IDENTITY_AUTO_DISCOVERY=false` 会重新触发这个问题，除非你本来就不需要系统通知。
- **Linux** 目前未在 `electron-builder.yml` 中配置 `linux` 目标；需要时补 `linux: { target: [AppImage, deb], icon: build/icon.png }` 后用 `--linux` 构建（需在 Linux 或 Docker 中执行）。
- 版本号取自 `apps/desktop/package.json` 的 `version`，发版前先改这里。

### GitHub 发版

[Desktop release](https://github.com/consistent-k/ZhuiXun/actions/workflows/release.yml) 支持两种入口。普通主干 CI 只构建和测试代码，不生成安装包。

| 操作 | 结果 |
| --- | --- |
| 在 Actions 中手动运行工作流，选择待验收分支 | 检查版本说明、运行 `pnpm verify`，在 macOS arm64 和 Windows x64 原生打包。测试包见本次运行的 Artifacts，不创建 Release |
| 推送与桌面版本一致的稳定版标签 | 重新执行上述检查与打包，校验附件后创建 GitHub Release 草稿。维护者验收后手动发布 |

请按 [桌面版发布清单](desktop-release.md) 先试包、再验收和打标签。发布说明来自 [CHANGELOG.md](../CHANGELOG.md)。

## 常用命令

```bash
pnpm install                       # 安装依赖（需 pnpm >= 12）

pnpm start                         # 一键开发：后端 bundle:watch + desktop vite（自动拉起 Electron）

# 纯 web 分离模式（不启动 Electron）
pnpm dev:backend                   # 独立后端（tsx watch，端口 31001）
pnpm dev:web                       # 纯 web 渲染进程（WEB_ONLY=1 vite，端口 8080，不拉起 Electron）

# 后端（单独）
cd apps/backend && pnpm dev        # standalone 开发模式（tsx watch，端口 31001）
pnpm bundle                        # 打包为 dist/server.js（esbuild 单文件，供主进程 import）

# 桌面（单独）
cd apps/desktop && pnpm dev        # vite（经 vite-plugin-electron 构建 main/preload 并拉起 Electron）
cd apps/desktop && pnpm dev:web    # vite 纯 web（WEB_ONLY=1，不拉起 Electron）

# 打包
pnpm package                       # 后端 bundle + desktop vite build + electron-builder（当前平台）
pnpm package:mac                   # macOS dmg + zip（仅 macOS 上可执行）
pnpm package:mac:universal         # macOS 通用包（arm64 + x64）
pnpm package:win                   # Windows x64 安装版 + 免安装版（可在 macOS 交叉构建）
pnpm package:all                   # macOS + Windows 一次出齐（仅 macOS 上可执行）

# 校验
pnpm --filter @zhuixun/backend test:eval  # 离线运行对话场景和两种模式的行为评测
pnpm verify                        # 与 PR/发布相同：lint、全 workspace 类型、测试类型、默认测试及全后端覆盖率门禁
pnpm build                         # 构建全部应用：backend（由 CLI bundle）、CLI 与 desktop
pnpm --filter @zhuixun/cli smoke    # 构建后验证 CLI --help / --version，不启动后端
pnpm typecheck                     # 全 workspace 类型检查
pnpm lint                          # eslint
```

## 服务地址

| 服务 | 地址 | 说明 |
| --- | --- | --- |
| 后端 API | http://localhost:31001 | Node.js（Hono），跑在 Electron 主进程内 |
| 健康检查 | http://localhost:31001/health | 返回 `ok` / `degraded`（含 MCP 状态、权限基线来源、Hooks 状态） |
| 技能列表 | http://localhost:31001/api/skills | 返回已发现技能的元数据（含启停状态） |
| 会话流式接口 | http://localhost:31001/api/chat/stream | SSE 流式响应 |
| 前端 Vite（仅 dev） | http://localhost:8080 | 开发服务器 |

## 技术栈

| 层级 | 技术选型 | 说明 |
| --- | --- | --- |
| 桌面应用壳 | Electron | 跨平台桌面应用（macOS + Windows），Chromium + Node.js 运行时 |
| 前端框架 | React 19 + TypeScript | UI 界面（渲染进程） |
| UI 组件库 | antd 6 + antd-style | 组件库 + CSS-in-JS |
| 状态管理 | Zustand | 轻量级状态管理（含 persist 中间件） |
| AI 核心 | Vercel AI SDK 7（`ai@7` + `@ai-sdk/*@4.x`） | `streamText` / `useChat`、Tool 调用、流式响应 |
| 后端服务 | Node.js + Hono | 由 **Electron 主进程在进程内**直接起（非子进程），监听 `localhost:31001` |
| MCP 集成 | `@modelcontextprotocol/sdk` | 通过 stdio 接入外部 MCP 服务 |
| 本地存储 | `~/.zhuixun/`（后端落盘） | 会话 / 记忆 / 技能 / 配置的真源都在后端，前端 store 只是镜像 |

## 项目结构

```
ZhuiXun/
├── apps/
│   ├── cli/                   # 终端客户端 zhuixun
│   ├── desktop/               # Electron 桌面应用
│   │   ├── electron/          # 主进程 + preload（main.ts / preload.ts）
│   │   ├── src/               # 渲染进程源代码（React）
│   │   ├── vite.config.ts     # vite + vite-plugin-electron（统一构建三端）
│   │   └── electron-builder.yml  # 打包配置（dmg / nsis / portable）
│   └── backend/               # Node.js 后端（Hono），bundle 为 dist/server.js
│       ├── src/               # 后端源代码（server.ts 导出 startServer）
│       └── tsup.config.ts     # 后端打包配置（单文件 ESM）
├── packages/                  # 共享契约、国际化及渠道包（shared / i18n / channels-core / channel-*）
├── pnpm-workspace.yaml        # pnpm 工作区配置
├── settings.example.json / .mcp.example.json   # 配置模板（复制后填写，不进 git）
└── package.json               # 根 package.json
```

> 注：跨 HTTP 的契约 DTO 统一放在 `packages/shared`（纯类型、零运行时、构建时擦除）；后端内部 domain/落盘类型刻意不收。Electron 主进程 `import` 后端 bundle 在进程内起 HTTP，渲染进程通过本机 HTTP 访问，默认端口 31001 被占用时由主进程选择可用端口并通过 preload 提供。

## 运行护栏与上下文

- **模型重试**：限流 / 过载 / 网络中断时自动重试（请求建立阶段由 SDK 按 `retry-after` 退避；首个确定性输出前的流式错误由后端退避重试，界面显示「正在重试（n/m）」）。已开始输出后不再自动重试，消息下方提供「重试」。密钥无效、模型不存在等错误给出可读提示。
- **循环护栏**：单轮工具调用步数上限（默认 40）、同一工具以相同错误或相同参数重复调用达到阈值（默认 3）时暂停，达到前一次先提示模型换方法；暂停后消息下方提供「继续」。在「设置 → 运行护栏」调整。
- **Prompt 缓存**：Anthropic 模型为稳定的系统提示前缀与最新消息打缓存断点；OpenAI 及兼容网关由服务端自动缓存。用量指示器展示缓存读 / 写 token。
- **上下文压缩**：超阈值自动摘要早期消息；也可在输入框发送 `/compact [需要保留的要点]` 手动压缩（不受自动压缩开关影响，会话生成中不可用）。

## 仓库约定

[CLAUDE.md](../CLAUDE.md) 和 [AGENTS.md](../AGENTS.md) 说明模块边界、测试要求及跨文件约定。
