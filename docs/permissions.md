# 权限与安全

[返回首页](../README.md) · [安装](getting-started.md) · [使用](features.md) · [扩展](skills.md) · [权限](permissions.md) · [开发](development.md) · [排障](troubleshooting.md)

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
