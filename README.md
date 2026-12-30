# 追寻 · 个人 AI 助理

## 项目概述

追寻是一款桌面个人 AI 助理，基于 **Electron + React 19 + Node.js（Hono）+ Vercel AI SDK 7** 技术栈构建。能力通过可插拔的**技能（Skills）**与 **MCP 连接器**扩展，支持多模型 provider、长期记忆、智能体风格、会话管理、声明式权限策略、Hooks 与 slash 命令。

桌面版和 CLI 共用 `~/.zhuixun` 中的设置和会话。

## 下载与安装

发布后可在 [GitHub Releases](https://github.com/consistent-k/ZhuiXun/releases) 下载桌面版。若列表为空，说明还没有公开版本，可按下方「快速开始」从源码运行。

| 平台                 | 下载文件                      | 使用方式                                     |
| -------------------- | ----------------------------- | -------------------------------------------- |
| macOS · Apple 芯片   | `ZhuiXun-<版本>-arm64.dmg`    | 打开磁盘映像，将追寻拖到「应用程序」         |
| Windows x64          | `ZhuiXun-Setup-<版本>.exe`    | 运行安装程序，可选择安装目录                 |
| Windows x64 免安装版 | `ZhuiXun-<版本>-portable.exe` | 直接运行，无需安装。会话与配置仍写入用户目录 |

以上桌面包内置运行环境，普通对话无需另装 Node.js 或 pnpm。部分 MCP 服务和技能脚本可能需要额外工具。首次打开后按引导配置模型，已有用户可在「设置 → 模型配置」修改。

当前 macOS 使用临时签名，未公证，Windows 未配置代码签名证书。请先核对下载来源和对应平台的 `SHA256SUMS-*.txt`。首次发布范围不含 Intel Mac 和 Linux。

## 执行权限与沙盒

输入框的权限菜单决定本轮如何审批、在哪里执行。默认使用「请求批准」，切换权限不会修改其他会话。

| 权限模式 | 文件与网络范围 | 审批方式 |
| --- | --- | --- |
| 请求批准 | 工作区沙盒，命令离线 | 需要授权时由你确认 |
| 帮我批准 | 与请求批准相同 | 自动审查符合条件的命令与项目编辑，必要时交给你确认 |
| 完全访问权限 | 解除命令沙盒，按本机用户权限访问文件和网络 | 桌面原生弹窗确认后跳过常规审批，明确拒绝和敏感路径保护仍生效 |

- 前两种模式在 macOS 使用 Seatbelt 隔离 Bash 和命令 Hooks。主工作目录及会话临时目录可写，附加目录只读。内置文件工具检查路径、链接和敏感文件。技能仅加载说明，不挂载技能代码、MCP 和命令连接器。系统不支持或自检失败时，受限模式停用 Bash 和命令 Hooks，保留带路径校验的文件工具，不自动解除隔离。
- 网页读取通过 WebFetch 处理，遵守「设置 → Web 访问」。受限模式下未经授权的网页需要确认，允许列表中明确指定的 HTTPS 域名可按已有策略访问，跨源重定向受限。模型通信、应用自身存储和独立启动的服务不在命令沙盒内。
- 桌面端按会话记住权限模式。首次启用完全访问需原生确认，刷新或重启后自动恢复，无需再次确认。切换到其他权限模式或删除该会话会撤销授权。后台轮次、自动化、渠道和独立后台任务不继承授权。子智能体不继承父会话的完全访问权限。由主智能体按任务申请能力，纯文本任务不挂载工具。
- 沙盒无法替代虚拟机。命令超时、输出、单进程 CPU 和单文件大小限制不等于整项任务的内存或磁盘配额。

## 任务中心

自主任务进度必须包含执行 ID、修订号、创建时间与轮次列表。启动时遇到不完整记录，会备份原检查点并只加载有效记录。暂停、恢复、停止和补充要求均须携带当前执行 ID 与修订号，过期或缺少标识的操作会被拒绝。

- **任务列表** 汇总自主任务、后台任务和正在运行的自动化。新建自主任务会创建独立会话。自主任务最多同时执行两轮（每个会话一轮），其余按排队顺序推进，等待期间不扣轮数。可在详情里补充下一轮要求、暂停后续轮次、查看协作记录或回到原会话处理审批。停止后续轮次不会撤销当前操作。
- **固定提醒** 在「任务中心 → 自动化 → 新建自动化」选择系统通知、会话或两者。客户端运行时按本地时间直接投递，不依赖模型。标题和正文可使用 `{{time}}` 引用计划时间。桌面通知在前台也会尝试发送，未收到系统展示确认时回退到会话，并在运行历史中标注。退出客户端后无法按时提醒。
- **自动化** 管理定时规则、立即触发和单条规则的运行记录。停用规则不会撤销已启动的执行。模型输出截断或工具护栏中止时，保留已返回的内容并记录失败，不自动重放本次操作。
- **执行历史** 汇总各来源保留的运行记录和用量。自主任务保留最近 100 条结束记录，删除或回滚会话时清理对应记录。复制为新任务会开启新会话，执行前请核对已完成的写入与发送。

自主任务完成执行后，在「执行历史」打开任务详情，可预览、逐项授权下载本批文件，人工验收或填写反馈要求重新交付。重新交付沿用原会话和任务预算设置，另计新一轮用量。历史记录保存当时的决定和文件核对标识。若当前位置的文件已发生变化，需重新核对，不能把此前的验收结论直接用于新内容。

自主任务可以要求交付文件或独立复核。验收时复查最近一批登记文件的可访问范围和非空状态，独立复核依赖模型判断。关联清单未完成、验收未通过时会要求修正，重复失败时暂停。重新启动应用后，未完成目标须手动核对后继续，不会自动重放操作。

执行预算在每轮结束后检查。Token 和费用包含该轮主模型与委派调用，按供应商返回的用量与配置单价估算。工具次数计算主模型调用，执行时长累计自驱轮次耗时。达到上限后不再发起下一轮，已发请求可能超额。手动对话、审批续跑以及独立后台任务不计入自主任务预算。

## 智能体协作

主智能体根据用户目标动态定义每位助手的名称、职责、任务和能力，自行决定人数、并行分工与依赖顺序。无需配置任何模板。在「能力中心 → 智能体」可选建用户模板以复用指令、指定模型、预算和权限上限。自定义模型会接收任务材料，请确认其适合处理相关数据。

两种对话模式统一用 `spawn_agent({agents:[{name,instructions,task,capabilities}]})`，单项也传数组。每项独立选择 `templateId`、能力和交付方式。空能力数组只分析材料，`read` 读取文件，`skills` 读取技能说明，`web` 访问网页，`write`、`shell`、`mcp` 还要通过 `requiredTools` 逐项声明执行工具。模板和会话策略只能收窄权限。独立复核用 `mode: review`，修改提案用 `mode: propose`，两者禁止写入、执行命令或调用 MCP。默认隔离上下文，获准共享时可用 `context: fork`，不继承权限。共用材料放入 `material`，`sourceUrls` 可指定本轮 WebFetch 成功读取的最多三个公开网页，按页最多共享 15000 字符。

自主任务通过 `submit_goal` 提交完成或等待用户的结论，定时任务通过 `submit_automation` 提交成功或失败。普通回复不会改变这些状态。子智能体遇到阻塞时调用 `report_blocked`，独立复核用 `submit_review`，修改建议用 `submit_proposal`。提交工具必须单独调用，复核验收还需核对实际读取记录。模型未提交有效的定时任务结果时，系统保留已有文本和用量，并记为失败。

子智能体进度复用聊天 SSE 的瞬态事件 `data-agent-progress`，重连时随当前轮次回放，耗时由客户端本地计时。会话输入框上方显示本轮进度，可展开查看分工、耗时、步数、最近调用和结果。回复结束后进度面板自动收起，结果保留在会话的工具卡片中。每轮最多接纳 16 项，同时执行 4 项。主会话通过 `list_agents` 查看进度、`send_message` 追加指令、`stop_agent` 取消执行。按 agentId 领取或用 `wait_agent({all:true})` 领取全部，重复读取不重复计费。用 `resume_agent` 从最近成功的上下文继续，沿用名称与 agentId，每次重新检查权限和预算，生成新 runId。`close_agent` 释放线程。最近 32 个会话各可保留 32 个助手，回滚、清理或重启后不能续聊。执行记录与任务验收另行落盘。

联网调研可使用已启用的 WebFetch。受控执行须在委派时声明相应能力并用 `requiredTools` 逐项指定工具。使用自定义模板时还须符合模板的工具白名单。文件修改和命令仅限前台可写工作区沙盒已挂载的 Edit、Write、Bash。MCP 仅允许已挂载且未延迟加载的工具全名。所有调用仍经过审批策略与 Hooks，普通模式下需要确认的操作会被拒绝。并行编辑应划分不同的文件范围。

有未完成的清单时，派发需关联已有 `taskId`，无关任务显式传 `independent:true`。普通任务失败且已领取后，主会话可亲自补做，在 TaskUpdate 中用 `takeoverOf` 指明最新失败运行的 runId，并在 `acceptance` 写明补做和核验依据。原运行仍记为失败，独立复核与提案不能用这种方式通过。

WebFetch 支持网页、纯文本、Markdown、JSON、RSS 和 Atom。同会话相同网络策略下，主会话和助手共享 15 分钟的内存正文缓存，合并并发下载。审批逐次执行，`refresh:true` 重新抓取，`offset` 可接续上次的 `nextOffset`，`focus` 定位原文关键词。

传入 `prompt` 说明核实目标。默认 `mode:auto` 仅对超过 4,000 字符的非 JSON/XML 页面片段且未指定关键词时启用独立阅读。`raw` 直接返回原文，`extract` 对当前片段强制提问。阅读器使用调用方的模型和额度，不带会话历史、工具及技能。结论中的引文需逐字匹配原文，否则返回有界原文和降级原因。原文匹配无法证明推论正确。

在「设置 → Web 访问 → 网页搜索」添加 Tavily、Brave Search、智谱、Exa、SearXNG 或自定义服务。选择默认服务，开启网页搜索并保存。测试连接会将固定的 `example domain` 发往已保存的服务，可能消耗额度。密钥只在本机设置中保存，读取配置时只显示是否已配置。搜索配置不参与导入导出。

默认只查一个服务。可选失败后按列表顺序切换，或并行调用全部启用服务，用倒数排名融合并按网址去重。额外服务会收到查询并可能单独计费。空结果不触发故障切换。搜索结果在当前会话按配置缓存 15 分钟，仅用于发现线索，引用前另用 WebFetch 核查原文。

模型只传 `query`、可选的 `limit`（1–10）、`includeDomains` 和语言、时间偏好。域名过滤对所有服务生效，语言和时间按接口能力发送。自定义服务支持 HTTPS GET 查询参数或 POST JSON 单字段，认证支持无密钥、Bearer 或 X-API-Key。比如查询字段设为 `keyword`、结果路径为 `data.items`，每项可将 `link`、`name`、`summary` 分别映射成网址、标题和摘要。搜索接口不跟随重定向。

联网助手接近预算时会尝试提前总结，领取结果附带最多 12 个已读页面的来源与短摘录。失败时这些材料仅作线索。写入 Markdown 后会提示缺少本轮读取记录的链接，正文是否支持具体主张仍需逐项核对。长技能说明通过 `load_skill` 的 `nextOffset` 作为下一次 `offset` 分页读取。

每次派发和续聊独立计算预算，调用前估算历史输入，调用后按实际用量检查。已发出的请求仍可能超额。续聊历史超出预算时，先关闭旧线程，再携带精简材料重新派发。独立复核须申请 read 或 web、实际读取原始文件或网页并明确给出通过结论。要求交付文件时还要覆盖最新一批登记文件。

审批续跑时，授权发生变化的未领取任务只能领取失效状态，不能继续使用旧材料或验收。子任务取消后最多等待 2 秒，超时会报告待取消。底层工具可能仍在执行，重试前请核对实际变更。

续聊失败或取消后，先领取结果，再从最近一次成功的上下文继续，仍遵守重试次数限制。提案模式只提供修改建议，应用时由主会话通过 apply_proposal 核对提案内容和版本并请求审批，写入后回读验证通过才可验收。定时委派默认关闭，开启后仅可处理文本。

## 终端客户端

在源码工作区运行 `pnpm dev:cli` 启动追寻 CLI。终端使用与桌面版相同的后端，支持流式对话、工具审批、会话恢复，以及 Telegram 和微信渠道管理。详见 [CLI 使用说明](apps/cli/README.md)。

## 会话导入与导出

在侧栏可导出单个会话或全部会话。JSON 文件保存会话记录，不包含附件原文件、项目目录或文件备份。迁移设备时请另行保存需要的文件。若提示有会话文件缺失，请保留之前的完整备份。导出包中的 `skipped` 记录本次索引中找不到正文文件的条数。

导入支持单个会话 JSON、会话数组和整包文件。遇到相同或保留的标识时，应用会为导入的会话分配新标识。原项目不在当前项目列表时，会话暂时显示在「未分组」。

## 项目文件与版本

工作区仅支持 v2 格式的 `workspace.json`。其他格式不会自动迁移或覆盖，相关会话的工作区操作将报错。

点击侧栏项目或「未分组」旁的文件按钮，查看各会话通过 `register_artifact` 正式登记的交付文件。这里不扫描本地目录。同一会话重复交付同一路径时展示最近一次登记。点击文件在抽屉中预览，「更多操作」可回到来源会话、设置显示名、关联项目或重新定位移动后的文件。关联项目仅用于归档，不授予读取权限。

- **在对话中使用**。点击消息文件卡片进行预览、下载或引用。输入框「添加附件 → 引用已有文件」可在当前分组、最近七天或全部项目中选择。引用标签仅保存在本会话草稿中。也可在文件预览或历史版本中引用一段文字。
- **查找以往交付**。前台对话可用 `search_artifacts` 检索当前项目（或未分组）的文件名、标题及会话名，遇到多个可能匹配的文件应先请用户选择。`read_artifact` 只读取授权范围内的文本，最多返回前 64000 字并标明是否截断。跨项目查询和读取均需单独确认。来源文件要求额外授权时，需手动引用。后台任务不挂载这两个工具。
- **任务文件**。创建自主任务时可添加文本文件，确认引用内容后启动。执行详情汇集任务各轮交付。定时任务仍不具备本地文件工具，已投递到会话的结果可从运行历史打开。

- **版本与修改**。同一会话内同一规范路径共用版本记录。登记、内置 Write 和 Edit 成功后会尝试保存快照，限大小合规且无需额外读取确认的文件。需确认的文件在用户授权查看版本时建立快照。外部程序和 Bash 修改在下次查看版本时核对当前状态。每份文件上限 20 个版本，每个会话最多 1000 个版本、64 MiB，超出时先清理最旧的版本。删除会话或回滚相应轮次会移除对应记录。历史访问要求原文件仍可访问。
- **引用与核对**。一次最多引用 10 份文本文件，正文合计最多 64000 字，创建自主任务时含要求及来源信息合计最多 12000 字。发送前复查来源权限和版本。发送后引用正文将进入目标会话或任务记录，不会授予原文件的访问权限。
- **应用修改**。引用单份文件后的回复支持「核对修改」，重新核对版本、原文和选区后展示差异。也可直接在版本面板编辑、替换选区或恢复历史。写入前须确认，检测到外部变化会中止操作。仅允许回写主工作目录内通过读写策略和身份检查的普通文件。替换文件时保留普通权限位，不保证保留所有平台扩展属性。

## 会话工作面板

代码、纯文本和 JSON 默认显示源码，嵌套 JSON 可切换到树形浏览。CSV 支持表格筛选、排序和分页。Markdown、HTML 和 CSV 默认展示阅读视图，可切换源码。带行号的链接直接定位到源码。HTML 在隔离框架内运行内联样式和脚本，可展示交互、Canvas 和内嵌 SVG。默认阻止外部资源请求，依赖 CDN、相邻文件或后端接口的页面可能显示不完整。SVG 文件按图片预览，可切换源码。DOCX 支持基础段落排版，XLSX 支持切换工作表，旧版 DOC 和 XLS 请下载后打开。PDF 支持缩略图、页码跳转与文本搜索。

宽屏右侧留白足够时，悬浮摘要卡片汇集每轮任务、引用来源与交付产物，支持查看历史轮次；空间不足时隐藏。标题栏不设常驻入口，点击消息、附件或产物中的文件预览按钮打开右侧文件标签区。智能体使用 `register_artifact` 登记交付文件，普通源码修改不会自动列为产物。

点击消息文件名右侧的预览按钮，可查看 Markdown、文本/代码、图片或 PDF。PDF 默认适宽，可按 25% 步长放大至 300%，点击倍率恢复适宽，翻页保留倍率。预览只读，支持复制、手动刷新和下载；文本上限 1 MiB、图片 10 MiB、PDF 和 Office 文档 20 MiB，超限文件仍可经权限校验后下载。Write/Edit 更新已打开文件时提示刷新，不替换正在阅读的内容。

标签、顺序、当前标签及面板开关按会话保存，刷新和重启后恢复；宽窄窗口均使用页面内嵌分栏，预览宽度随空间收缩。文件访问仅限当前会话附件、有效项目目录及会话独立临时工作区，遵守 Read deny/ask/allow，恢复时重新校验权限。旧的共享临时目录不会自动授予新会话访问权限。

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

## 环境要求

以下要求适用于从源码开发和打包。

- **Node.js >= 26.15.1**（与根目录 package.json 及 CI 对齐）
- **pnpm >= 12**，仓库固定使用 `pnpm@12.21.0`
- Xcode Command Line Tools（macOS）

## 快速开始

### 1. 安装依赖

```bash
# 在项目根目录执行
pnpm install --frozen-lockfile
```

### 2. 配置密钥（自托管）

运行时配置的真源是用户可写目录的 `~/.zhuixun/settings.json`（模型接入 + `env` 环境变量透传），**含明文 apiKey、不进 git**：

```bash
# settings.json：模型 providers 与 activeModel + env 段（PORT、日志等）
mkdir -p ~/.zhuixun
cp -n settings.example.json ~/.zhuixun/settings.json   # 按需填写；模型配置也可在应用「设置」里填
cp -n .mcp.example.json ~/.zhuixun/.mcp.json           # 按需修改 MCP 服务命令与参数
```

两个文件都是可选的：不拷贝也能启动，模型在「设置 → 模型配置」里填，MCP server 在「能力中心 → 连接器」里增删（写回 `~/.zhuixun/.mcp.json`）。路径可用 `SETTINGS_CONFIG_PATH` / `MCP_CONFIG_PATH` 覆盖，二者均不进版本库。启动时 `config/bootstrap-settings` 把 `settings.json` 的 `env` 段注入 `process.env`（**已存在的真实环境变量优先，不被覆盖**），`.mcp.json` 内只写 `${VAR}` 占位符，运行时解析为对应的 `process.env` 值。

> 安全底线：`ZHUIXUN_DANGEROUSLY_SKIP_PERMISSIONS` / `API_AUTH_TOKEN` / `ALLOWED_ORIGINS` 等敏感键**不会**从 `settings.json` 的 `env` 段注入，必须通过真实环境变量 / CLI 提供。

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

### 4. 生产构建 / 打包

```bash
pnpm package
```

根脚本依次执行：

- `pnpm --filter @zhuixun/backend bundle`：用 tsup/esbuild 把后端打包为单一 `dist/server.js`（导出 `startServer()`，无需 node_modules）；
- `pnpm --filter @zhuixun/desktop package`：`vite build` 经 **vite-plugin-electron** 产出渲染进程 `dist/` + 主进程 `dist-electron/main.js` + preload `dist-electron/preload.cjs`，再 `electron-builder` 出当前平台安装包（各平台命令见下方「按平台打包」）；
- `electron-builder.yml` 的 `extraResources` 把 `apps/backend/dist` 拷入安装包的 `resources/backend/`。

运行时 Electron 主进程 `app.whenReady` 后 `import` `resources/backend/server.js` 调 `startServer()`，在**进程内**监听 `localhost:31001`；窗口确认退出后在 `will-quit` 优雅关闭（无子进程）。

macOS 关闭主窗口后可从 Dock 恢复，Windows 可从系统托盘恢复。关闭窗口期间会话和后台任务继续运行。macOS 可用菜单「追寻 → 退出追寻」或 `⌘Q` 退出，Windows 可用托盘菜单「退出追寻」。

#### 按平台打包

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

#### GitHub 发版

[Desktop release](https://github.com/consistent-k/ZhuiXun/actions/workflows/release.yml) 支持两种入口。普通主干 CI 只构建和测试代码，不生成安装包。

| 操作 | 结果 |
| --- | --- |
| 在 Actions 中手动运行工作流，选择待验收分支 | 检查版本说明、运行 `pnpm verify`，在 macOS arm64 和 Windows x64 原生打包。测试包见本次运行的 Artifacts，不创建 Release |
| 推送与桌面版本一致的稳定版标签 | 重新执行上述检查与打包，校验附件后创建 GitHub Release 草稿。维护者验收后手动发布 |

首次发布候选版本为 `2.0.0`。请按 [桌面版发布清单](docs/desktop-release.md) 先试包、再验收和打标签。发布说明来自 [CHANGELOG.md](CHANGELOG.md)。

### 5. 配置 AI 模型

1. 应用启动后，点击侧栏左下角「设置」→「模型配置」
2. 点击「添加提供方」，搜索服务商或选择自定义协议。预设附带官方文档和密钥入口。填写密钥后可展开高级连接设置核对地址，点击「保存并获取模型」。首次引导使用相同预设，直接填写模型 ID。
3. 勾选模型，或用逗号、换行分隔手动输入模型 ID。首个模型自动设为默认，后续可在模型行单独测试、设为默认或调整上下文窗口、附件限制和价格。测试会向提供方发送请求，可能产生费用。

百度千帆使用 V2 API Key，讯飞星火填写对应版本的 APIPassword，魔搭填写访问令牌。阿里云百炼北京地域需要工作空间 ID。普通 API 与编程套餐的密钥和计费方式可能不同，按所购套餐选择入口，遵守服务商对工具及自动化使用的限制。Ollama、LM Studio 和 vLLM 使用本机默认端口，未开启鉴权时可留空。切换协议或地址需要重新输入密钥。

4. 点击输入框右下角的模型名可切换当前会话的模型，从下一轮生效。手动选择的模型随会话保存，重启后仍然生效。新会话跟随全局默认，已有会话选择「跟随默认」可清除单独设置。
5. 在模型行打开「设置 → 推理强度」。OpenAI、Anthropic 和 Google 原生接口通过 SDK 能力表自动识别档位。OpenAI 兼容接口和未识别的模型默认隐藏强度选择器，可选「自定义」，按服务商文档勾选支持的档位，无需改代码。选「禁用调节」会隐藏档位选择器并省略强度参数，和明确发送关闭推理的 `none` 不同。
6. 模型设置中的默认强度与输入框的档位选择器同步，所有使用该提供方和模型的会话从下一轮起生效。选「跟随模型默认」会省略强度参数。设置保存在 `model.providers[].modelMeta[模型名].reasoning`，其中 `efforts` 缺省表示自动识别，空数组表示禁用，`default` 表示选中档位。兼容接口使用 `reasoning_effort`，自定义选项不会改变供应商协议。

配置写入 `~/.zhuixun/settings.json`，apiKey 只存后端、不回传前端。

## 技能（Skills）

应用**不内置技能**，技能全部来自本地目录，按以下根扫描（后扫的同名技能覆盖先扫的）：

| 目录 | 来源 | 说明 |
| --- | --- | --- |
| `~/.agents/skills`、`~/.agents` | builtin（只读） | 兼容跨工具技能约定，只发现不写入；可启停、导出，不可编辑/删除。`SKILLS_EXTERNAL_DIRS` 可覆盖 |
| `~/.zhuixun/skills` | user（可写） | 主技能根，前端增删改、导入的技能都落这里。`SKILLS_USER_DIR` 可覆盖 |

每个技能是一个目录，含 `SKILL.md`（YAML frontmatter + 流程正文，加载后作为 instructions 返回），frontmatter 支持 `name`、`description`、`triggers`、`allowed-tools` / `disallowed-tools`（Claude Code 风格的单行逗号串）、`metadata.display_name`（中文展示名）等。

技能目录与 `list_skills` 中的 `declaredTools` 列出扣除排除项后的基础工具声明。渐进模式可在加载匹配技能时绑定候选池中的 Bash、Read、Write、Edit 和 Web 工具。沙盒限制、命令范围与审批仍然生效。

`load_skill` 返回的 `runtimeTools` 列出此时已挂载的基础工具，`skillTools` 列出技能关联且已挂载的工具。仅提供操作流程的技能也可以使用本轮已有工具。加载不会自动执行命令。资源位置以返回的 `directory` 和 `files` 为准。

获取技能的方式：

- **技能页 → 技能**：新建 / 编辑 / 删除、导入（`.md` 或 `.zip`）、导出、启用 / 停用（停用集记录在 `skills-state.json`）。
- **技能广场**：浏览 SkillHub 并一键安装到 `~/.zhuixun/skills`。
- **能力中心 → 连接器**：统一管理 MCP 与 CLI 应用。按声明生成凭证表单，支持多字段、Token/完整授权结果地址、浏览器 OAuth，以及 CLI 的安装/登录/状态检查/暂停/退出；仍保留「自定义 MCP」（stdio / SSE / Streamable HTTP），并支持自定义 Header。目录与状态不回传秘密，编辑已有 Header 留空保留已存值。百度网盘个人连接无需创建开放平台应用，新连接使用 Header；Linear 走 SDK OAuth；腾讯会议作为 CLI 适配示例，由用户点击后安装官方固定版本组件到专用目录，默认测试不安装或登录。CLI 调用使用 AI SDK 工具和既有审批/Hooks。新增应用的声明与验证方式见 [通用连接器说明](apps/backend/src/modules/connectors/README.md)，新对话使用最新连接状态。

## 智能体风格

「设置 → 智能体风格」提供内置的**标准 / 循证严谨 / 简明高效**，也可以创建自定义风格。风格只影响语气、结构、详略和术语解释方式，不改变事实判断、工具权限、项目要求或记忆事实。

- **生效时机**：所有新旧会话统一使用全局风格。切换后从下一条消息起生效，已生成的回答保持不变。
- **存储位置**：自定义风格与默认选择落在 `~/.zhuixun/settings.json` 的 `persona` 段。

会话建档时可以指定项目。已有会话通过 `PATCH /api/conversations/:id/project` 修改归属，将 `projectId` 设为 `null` 可移回未分组。

自动化清单损坏时，调度器会暂停自动重试。确认需要清空损坏的清单后，可调用 `POST /api/automation/reset-corrupt`。返回 `true` 表示原文件已隔离到同目录的 `index.json.corrupt-<时间戳>`，调度器会重新读取清单。正常或不存在的文件不会重置，版本过高时需升级应用。备份同名时会追加随机后缀。

任务清单损坏时，读写会报错并保留原文件。确认要清空该会话的损坏清单后，可调用 `POST /api/conversations/:id/tasks/reset-corrupt`。返回 `true` 表示已将原文件改名为 `<id>.json.corrupt-<时间戳>`，下一次创建任务会从空清单开始。正常清单或文件不存在时返回 `false`。自驱目标的检查点在启动时自动备份损坏文件并保留有效记录，备份失败时暂停写入。

多窗口编辑同一会话时，窗口重新获得焦点会刷新会话列表。标题、项目和模型的 PATCH 请求可以携带 `expected`，填入编辑前的字段值（未分组或跟随默认模型时为 `null`）。若原值已改变且目标值与当前值不同，服务端返回 409，桌面端刷新列表。重命名弹窗会保留输入，方便核对后重新提交。不传 `expected` 的旧客户端仍直接写入。

桌面端整单保存消息时，`PUT /api/conversations/:id` 携带上一次确认的消息 ID 顺序 `baseMessageIds`。若其他窗口已追加消息，服务端按现有顺序合并独立追加，通过 `mergedMessages` 返回合并结果。若历史已回滚，或重新生成和其他窗口的追加冲突，服务端返回 409。此时请先复制需要保留的内容再重新加载。省略该字段的旧客户端仍走整单替换。

## 运行护栏与上下文

- **模型重试**：限流 / 过载 / 网络中断时自动重试（请求建立阶段由 SDK 按 `retry-after` 退避；首个确定性输出前的流式错误由后端退避重试，界面显示「正在重试（n/m）」）。已开始输出后不再自动重试，消息下方提供「重试」。密钥无效、模型不存在等错误给出可读提示。
- **循环护栏**：单轮工具调用步数上限（默认 40）、同一工具以相同错误或相同参数重复调用达到阈值（默认 3）时暂停，达到前一次先提示模型换方法；暂停后消息下方提供「继续」。在「设置 → 运行护栏」调整。
- **Prompt 缓存**：Anthropic 模型为稳定的系统提示前缀与最新消息打缓存断点；OpenAI 及兼容网关由服务端自动缓存。用量指示器展示缓存读 / 写 token。
- **上下文压缩**：超阈值自动摘要早期消息；也可在输入框发送 `/compact [需要保留的要点]` 手动压缩（不受自动压缩开关影响，会话生成中不可用）。

## slash 命令

在输入框输入 `/` 弹出命令联想：

| 命令              | 说明                                   |
| ----------------- | -------------------------------------- |
| `/new`            | 新建对话                               |
| `/help`           | 列出所有命令                           |
| `/compact [要点]` | 手动压缩当前对话上下文                 |
| `/<自定义> 参数`  | 用户命令宏：把模板展开为完整提示词发送 |

自定义命令在「设置 → 命令」中管理，落在 `~/.zhuixun/commands/<name>.md`（`COMMANDS_USER_DIR` 可覆盖）：frontmatter 写 `description`、`argument-hint`，正文是模板，`$ARGUMENTS` 替换为全部参数、`$1`…`$9` 为按位参数（支持引号）。命令只是提示词模板，不执行任何程序。气泡显示原文，展开内容随消息保存。

## Hooks

在工具调用前（`PreToolUse`）、后（`PostToolUse`）与回答结束（`Stop`）以本机 shell 执行命令，例如格式化、lint、通知。配置文件 `~/.zhuixun/hooks.json`（`HOOKS_CONFIG_PATH` 可覆盖）**只能手工编辑**：

```json
{
    "PreToolUse": [
        { "matcher": "Bash|Write|Edit", "hooks": [{ "type": "command", "command": "~/bin/check.sh", "timeout": 10 }] }
    ],
    "PostToolUse": [
        {
            "matcher": "Edit|Write",
            "hooks": [{ "type": "command", "command": "npx prettier --write \"$ZHUIXUN_FILE_PATH\"" }]
        }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "~/bin/notify.sh" }] }]
}
```

- **信任闸口**：总开关默认关闭；文件内容（sha256）须在「设置 → Hooks」审阅后点「信任当前配置」才会执行，文件一改即回到「待信任」。信任状态不参与设置导入导出。
- **协议**：stdin 收到 JSON `{ event, sessionId, projectId, cwd, toolName, toolInput, toolOutput? }`，环境变量 `ZHUIXUN_HOOK_EVENT` / `ZHUIXUN_TOOL_NAME` / `ZHUIXUN_FILE_PATH`。退出码 0 时可在 stdout 输出 `{ "decision": "allow" | "deny" | "ask", "reason", "additionalContext" }`；退出码 2 表示阻断（stderr 为原因）；其它失败 / 超时（默认 10s，上限 60s）在 PreToolUse 降级为需确认。PostToolUse 的 `additionalContext` 回传给模型。
- 执行记录写入 `~/.zhuixun/audit/hooks-audit.jsonl`（不记录工具入参与产出）。

## 服务地址

| 服务 | 地址 | 说明 |
| --- | --- | --- |
| 后端 API | http://localhost:31001 | Node.js（Hono），跑在 Electron 主进程内 |
| 健康检查 | http://localhost:31001/health | 返回 `ok` / `degraded`（含 MCP 状态、权限基线来源、Hooks 状态） |
| 技能列表 | http://localhost:31001/api/skills | 返回已发现技能的元数据（含启停状态） |
| 会话流式接口 | http://localhost:31001/api/chat/stream | SSE 流式响应 |
| 前端 Vite（仅 dev） | http://localhost:8080 | 开发服务器 |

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

## 文档导航

- [CLAUDE.md](./CLAUDE.md) / [AGENTS.md](./AGENTS.md)：架构大图、跨文件约定与易踩的坑

## 故障排查

### Electron 启动失败

```bash
pnpm --filter @zhuixun/desktop exec electron --version   # 确认 Electron 二进制已下载
# 若缺失：pnpm rebuild electron（下载对应平台运行时）
xcode-select --install                                        # 安装 Xcode Command Line Tools（macOS）
```

### 后端服务无法连接（前端提示连不上 localhost:31001）

```bash
curl http://localhost:31001/health    # 检查后端是否运行（应返回 ok / degraded）
# 后端跑在 Electron 主进程内：确认 Electron 已启动，且 apps/backend/dist/server.js 已 bundle
# 单独调试后端：在 apps/backend 手动 pnpm dev（tsx）
# 残留占用：lsof -nP -iTCP:31001 -sTCP:LISTEN -t | xargs -r kill
```

### 流式接口报错只显示 "An error occurred."

后端 `createAgentUIStreamResponse` 已配置 `onError` 钩子透传真实错误；若仍看不到细节，检查「设置」或 `~/.zhuixun/settings.json` 中 LLM API Key 是否正确，以及 `/health` 的 `mcp` 字段是否为 `ok`/`degraded`。

### WebFetch 代理

在「设置 → Web 访问」填写可信 HTTP(S) 代理地址（无用户名和密码）。代理模式仅访问 HTTPS 443 端口。允许列表留空时不限制目标域名，填写后仅允许匹配的域名（支持 `*.example.com`）。禁止列表优先，每次重定向都会重新检查。

客户端会拦截已知本地域名和非公网 IP 字面量。目标域名由代理解析，可兼容本机 Fake-IP，但客户端无法核验代理实际连接的 IP。请仅使用能拦截内网和云元数据地址的可信代理。

例如，AI SDK 定时检查可填写 `registry.npmjs.org` 和 `raw.githubusercontent.com`。保存后可在同一页面测试 URL。代理地址属于本机配置，不参与导入导出。

代理留空时优先直连并固定已校验的公网 IP。macOS 上，如果 HTTPS 目标解析到合成地址，WebFetch 会核对虚拟网卡、DNS 和本机代理监听进程的代码签名。当前支持 Clash Mi 系统扩展的默认混合端口（IPv6 回环 `[::1]:7890`）。无法匹配时继续拒绝非公网地址，不扫描其他端口。其他代理或自定义端口可手动填写，手动配置优先。

## 安全考虑

1. **API Key / 密钥存储**：模型 apiKey 存于本地 `~/.zhuixun/settings.json`（明文、gitignore、文件权限 0600、永不回传前端）；MCP 密钥通过 `${VAR}` 占位符注入 `.mcp.json`，均不进版本库。
2. **应用数据**：处理在本地完成；调用 LLM / MCP 时按用户配置走对应服务。
3. **最小权限**：Electron 渲染进程 `contextIsolation: true` + `nodeIntegration: false` + `sandbox: true`，只经 HTTP 与后端通信、不下放 Node 能力；生产经自定义 `app://` 协议加载 SPA 并附加 CSP，外链交系统浏览器。后端仅绑定 `127.0.0.1`。
4. **工具审批**：每次工具调用依次经过 **声明式权限策略 → PreToolUse hooks → 已记住的授权**：
    - `Bash` / `Write` / `Edit` 默认需用户逐次确认（前端审批卡）；命中「已记住」的命令头 / 写入目录、或处于信任项目时免确认（`rm` / `sudo` 等高危及含 `&&` / `|` / 重定向的复合命令永不记忆）。
    - **团队基线**（「设置 → 命令授权 → 策略规则」只读展示）内置三类：危险命令需确认（`Bash(rm:*)`、`Bash(git push:*)`、`Bash(git reset:*)`、`Bash(git clean:*)`）、嵌套 shell 需确认（`bash` / `sh` / `zsh` / `eval` / `pwsh` / `powershell` / `cmd`）、密钥文件读取拒绝（`.env*`、`*.pem`、`*.key`、`~/.ssh`、`~/.aws`、本应用的 `settings.json` / `mcp-oauth.json`，同时作用于 Grep / Glob / LS）。`~/.zhuixun/policy/permissions.json`（`PERMISSION_POLICY_PATH` 可覆盖）存在时**整体替换**内置基线，损坏时所有工具调用需确认。
    - **用户规则**：同一面板增删 `deny` / `ask` / `allow` 规则，语法 `Tool` 或 `Tool(参数)`，如 `Bash(npm run:*)`、`Read(./secrets/**)`、`WebFetch(domain:*.example.com)`、`MCP(github_*)`；「试算」可查看某次调用会命中哪条规则。命令涉及 `~/.zhuixun` 一律需确认。
    - 拒绝 / 需确认 / 按规则放行的决策写入 `~/.zhuixun/audit/permission-audit.jsonl`。子智能体与 IM 渠道没有确认界面，需确认的调用一律拒绝。
    - 规则是纵深防御而非沙箱：变量拼接、脚本文件等仍可能绕过 Bash 规则；`cat .env` 不受 Read 规则约束（但 Bash 本身默认需确认）。

### ⚠️ 危险跳过审批模式（--dangerously-skip-permissions）

对齐 Claude Code 的同名标志。后端以下列任一方式启动后进入该模式，**所有原本需要确认的调用（`Bash` 含 `rm` / 复合命令、`Write` / `Edit`、策略 ask 规则、hook 要求确认）不再弹确认、直接执行**；**策略中的 deny 规则（含内置的密钥文件读取拒绝）与 hook 的拒绝仍然生效**：

```bash
# 方式一：CLI 参数（开发模式单跑后端时最方便）
cd apps/backend && pnpm start --dangerously-skip-permissions
# 方式二：环境变量（打包形态用，写进系统环境变量，Electron 主进程会透传给进程内后端）
ZHUIXUN_DANGEROUSLY_SKIP_PERMISSIONS=1 pnpm dev:backend
```

**这是高危能力，请仅在受控自用环境开启：**

- 本应用跑的是**本机真实 shell**，模型可无确认地删除 / 覆盖文件、联网。建议配合系统快照 / 容器 / 专用账号使用。
- 该模式**只认服务端启动态**（CLI 参数 / 环境变量），无法从前端界面或模型工具调用开启，也无法在运行时切换——改配置后需**重启后端**。
- **root/uid 0 下会拒绝启用**并降级为普通审批（仅告警），从机制上排除最坏情况。
- 开启后仍有可观测：后端启动打 `warn` 告警、`/health` 返回 `dangerSkipPermissions: true`、前端输入框底部常驻红色 Tag「已跳过所有命令确认」、`~/.zhuixun/audit/shell-audit.jsonl` 照旧全量记录每条命令（唯一事后追溯手段）。
- 与「设置 → 命令授权」的自动放行开关是**两个独立概念**：后者只对已记住的安全命令头免确认；本模式放行一切需确认的调用，且覆盖前者，但不越过 deny 规则。
