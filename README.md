<p align="center">
  <img src="apps/desktop/public/favicon.svg" width="88" alt="追寻标志">
</p>

<h1 align="center">追寻 · ZhuiXun</h1>

<p align="center">
  桌面 AI 助理。把资料放进项目，让多个智能体分头处理，在对话里核对和修改文件。
</p>

<p align="center">
  <a href="CHANGELOG.md"><img alt="仓库版本" src="https://img.shields.io/github/package-json/v/consistent-k/ZhuiXun?label=version&amp;color=303747"></a>
  <a href="#下载安装"><img alt="macOS Apple 芯片" src="https://img.shields.io/badge/macOS-arm64-303747"></a>
  <a href="#下载安装"><img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-303747"></a>
  <a href="https://github.com/consistent-k/ZhuiXun/releases"><img alt="GitHub 发布附件下载量" src="https://img.shields.io/github/downloads/consistent-k/ZhuiXun/total?label=downloads&amp;color=2459b8"></a>
</p>

<p align="center">
  <a href="https://consistent-k.github.io/ZhuiXun/">官网</a> ·
  <a href="https://github.com/consistent-k/ZhuiXun/releases"><strong>下载桌面版</strong></a> ·
  <a href="docs/getting-started.md">配置模型</a> ·
  <a href="#从源码运行">从源码运行</a> ·
  <a href="#文档">查看文档</a>
</p>

![追寻主界面，左侧按项目组织会话，右侧展示 24 人读书会的流程表和预算](docs/images/home.png)

> 截图来自追寻的实际界面。书店项目、对话、模型配置、技能条目和任务记录均为模拟数据。使用时需自行接入模型。

## 用追寻筹备一场读书会

“周六书店办读书会，24 人，预算 600 元。怎么让新读者愿意开口？”

第一轮拿到活动流程和预算后，可以把读者问卷、场地平面图和采购清单放进同一个项目，继续往下做。

### 分头核对问卷、场地和预算

让多个智能体同时检查不同材料。你可以看到每个助手负责什么、哪些已经完成，也可以请另一位助手独立复核结果。

![三个子智能体并行处理读者研究、场地规划和预算复核](docs/images/agents.png)

### 边聊边改现场手册

把方案整理成一页 Markdown，左侧讨论时间安排，右侧对照主持人和店员的分工。选中一段文字就能带回对话，写回文件前可以先看差异。

![聊天窗口与读书会现场手册并排显示，手册包含分工表和物料清单](docs/images/workspace.png)

### 把日常工作交给追寻

| [接入自己的模型](docs/getting-started.md) | [添加常用技能](docs/skills.md) |
| --- | --- |
| [![设置中的六家模型提供方和默认模型下拉列表](docs/images/models.png)](docs/images/models.png) | [![技能广场中的表格分析、会议纪要等示例](docs/images/skills.png)](docs/images/skills.png) |
| 设一个全局默认模型，按会话切换。也可接入 Ollama、LM Studio 等本地服务。 | 从技能广场安装技能，或把自己的工作流程写成技能。[权限允许时](docs/permissions.md)，还可通过 MCP 连接外部工具。 |
| **[安排定时任务](docs/features.md#任务中心)** | **[在深色模式下写作](docs/images/dark.png)** |
| [![自动化列表中的开店晨报和读书会提醒](docs/images/tasks.png)](docs/images/tasks.png) | [![深色模式下撰写给读者的邀请函](docs/images/dark.png)](docs/images/dark.png) |
| 每天生成晨会选题，每周五提醒核对报名。定时执行需要保持客户端运行。 | 在同一项目里继续写邀请函。桌面版和 [CLI](apps/cli/README.md) 共用本机设置与会话。 |

## 下载安装

前往 [GitHub Releases](https://github.com/consistent-k/ZhuiXun/releases)，按平台选择附件。桌面安装包已包含运行环境。

| 平台                 | 下载文件                      |
| -------------------- | ----------------------------- |
| macOS · Apple 芯片   | `ZhuiXun-<版本>-arm64.dmg`    |
| Windows x64          | `ZhuiXun-Setup-<版本>.exe`    |
| Windows x64 免安装版 | `ZhuiXun-<版本>-portable.exe` |

当前 macOS 包使用临时签名，未经公证，Windows 包未配置代码签名证书。安装前请核对下载来源与发布页的 `SHA256SUMS-*.txt`。

1. 首次打开按引导添加模型提供方，或进入「设置 → 模型配置」选择服务和模型。
2. 新建对话，试试上面的读书会问题。模型服务商可能按用量收费。
3. 需要操作文件或运行命令时，默认使用「请求批准」。确认前请检查目标路径和操作内容。

会话、记忆和设置保存在本机。调用云端模型或外部工具时，相关内容会发送给所选服务。了解[权限与沙盒](docs/permissions.md)。

## 从源码运行

需要 Node.js 26.15.1 或更高版本和 pnpm 12。macOS 还需安装 Xcode Command Line Tools。

```bash
git clone https://github.com/consistent-k/ZhuiXun.git
cd ZhuiXun
pnpm install --frozen-lockfile
pnpm start
```

启动后可直接在界面配置模型。纯 Web 调试、[服务地址](docs/development.md#服务地址)及打包命令见[开发指南](docs/development.md)。

## 文档

| 想做什么 | 从这里开始 |
| --- | --- |
| 安装并发出第一条消息 | [安装与模型配置](docs/getting-started.md) |
| 管理项目、预览文件、安排任务 | [使用指南](docs/features.md) · [终端客户端](apps/cli/README.md) |
| 添加技能、MCP 或自定义命令 | [扩展指南](docs/skills.md) · [连接器开发](apps/backend/src/modules/connectors/README.md) |
| 查看授权范围、审批规则和 Hooks | [权限与安全](docs/permissions.md) |
| 排查启动、连接和模型错误 | [故障排查](docs/troubleshooting.md) |
| 参与开发或打包发布 | [开发指南](docs/development.md) · [发布清单](docs/desktop-release.md) · [更新记录](CHANGELOG.md) |
