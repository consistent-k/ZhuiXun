# 技能、连接器与自定义命令

[返回首页](../README.md) · [安装](getting-started.md) · [使用](features.md) · [扩展](skills.md) · [权限](permissions.md) · [开发](development.md) · [排障](troubleshooting.md)

在「能力中心」添加技能或连接器。技能用来保存可复用的工作步骤，连接器让追寻调用已接入的外部工具。启用前请核对来源和所需权限。

![技能广场的卡片视图，条目和统计为演示数据](images/skills.png)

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

- **能力中心 → 技能**：新建 / 编辑 / 删除、导入（`.md` 或 `.zip`）、导出、启用 / 停用（停用集记录在 `skills-state.json`）。
- **技能广场**：浏览 SkillHub 并一键安装到 `~/.zhuixun/skills`。

## 连接器

在「能力中心 → 连接器」统一管理 MCP 与 CLI 应用。按声明生成凭证表单，支持多字段、Token/完整授权结果地址、浏览器 OAuth，以及 CLI 的安装/登录/状态检查/暂停/退出；仍保留「自定义 MCP」（stdio / SSE / Streamable HTTP），并支持自定义 Header。目录与状态不回传秘密，编辑已有 Header 留空保留已存值。百度网盘个人连接无需创建开放平台应用，新连接使用 Header；Linear 走 SDK OAuth；腾讯会议作为 CLI 适配示例，由用户点击后安装官方固定版本组件到专用目录，默认测试不安装或登录。CLI 调用使用 AI SDK 工具和既有审批/Hooks。新增应用的声明与验证方式见 [通用连接器说明](../apps/backend/src/modules/connectors/README.md)，新对话使用最新连接状态。

## slash 命令

在输入框输入 `/` 弹出命令联想：

| 命令              | 说明                                   |
| ----------------- | -------------------------------------- |
| `/new`            | 新建对话                               |
| `/help`           | 列出所有命令                           |
| `/compact [要点]` | 手动压缩当前对话上下文                 |
| `/<自定义> 参数`  | 用户命令宏：把模板展开为完整提示词发送 |

自定义命令在「设置 → 命令」中管理，落在 `~/.zhuixun/commands/<name>.md`（`COMMANDS_USER_DIR` 可覆盖）：frontmatter 写 `description`、`argument-hint`，正文是模板，`$ARGUMENTS` 替换为全部参数、`$1`…`$9` 为按位参数（支持引号）。命令只是提示词模板，不执行任何程序。气泡显示原文，展开内容随消息保存。

需要在工具执行前后运行脚本时，请参阅 [Hooks](permissions.md#hooks)。
