# 安装与模型配置

[返回首页](../README.md) · [安装](getting-started.md) · [使用](features.md) · [扩展](skills.md) · [权限](permissions.md) · [开发](development.md) · [排障](troubleshooting.md)

## 下载与安装

在 [GitHub Releases](https://github.com/consistent-k/ZhuiXun/releases) 下载桌面版。若没有适合你平台的安装包，可[从源码运行](development.md#快速开始)。

| 平台                 | 下载文件                      | 使用方式                                     |
| -------------------- | ----------------------------- | -------------------------------------------- |
| macOS · Apple 芯片   | `ZhuiXun-<版本>-arm64.dmg`    | 打开磁盘映像，将追寻拖到「应用程序」         |
| Windows x64          | `ZhuiXun-Setup-<版本>.exe`    | 运行安装程序，可选择安装目录                 |
| Windows x64 免安装版 | `ZhuiXun-<版本>-portable.exe` | 直接运行，无需安装。会话与配置仍写入用户目录 |

以上桌面包内置运行环境，普通对话无需另装 Node.js 或 pnpm。部分 MCP 服务和技能脚本可能需要额外工具。首次打开后按引导配置模型，已有用户可在「设置 → 模型配置」修改。

当前 macOS 使用临时签名，未公证，Windows 未配置代码签名证书。请先核对下载来源和对应平台的 `SHA256SUMS-*.txt`。首次发布范围不含 Intel Mac 和 Linux。

## 配置 AI 模型

首次打开时，按引导添加一个模型即可开始对话。如果已经完成引导，可以在设置里继续添加提供方。

![默认模型列表中的六个示例选项](images/models.png)

> 图中的服务商、模型 ID 和配置状态仅作演示。请按你的账号实际可用列表选择模型。

1. 应用启动后，点击侧栏左下角「设置」→「模型配置」
2. 点击「添加提供方」，搜索服务商或选择自定义协议。预设附带官方文档和密钥入口。填写密钥后可展开高级连接设置核对地址，点击「保存并获取模型」。首次引导使用相同预设，直接填写模型 ID。
3. 勾选模型，或用逗号、换行分隔手动输入模型 ID。首个模型自动设为默认，后续可在模型行单独测试、设为默认或调整上下文窗口、附件限制和价格。测试会向提供方发送请求，可能产生费用。

    百度千帆使用 V2 API Key，讯飞星火填写对应版本的 APIPassword，魔搭填写访问令牌。阿里云百炼北京地域需要工作空间 ID。普通 API 与编程套餐的密钥和计费方式可能不同，按所购套餐选择入口，遵守服务商对工具及自动化使用的限制。Ollama、LM Studio 和 vLLM 使用本机默认端口，未开启鉴权时可留空。切换协议或地址需要重新输入密钥。

4. 点击输入框右下角的模型名可切换当前会话的模型，从下一轮生效。手动选择的模型随会话保存，重启后仍然生效。新会话跟随全局默认，已有会话选择「跟随默认」可清除单独设置。
5. 在模型行打开「设置 → 推理强度」。OpenAI、Anthropic 和 Google 原生接口通过 SDK 能力表自动识别档位。OpenAI 兼容接口和未识别的模型默认隐藏强度选择器，可选「自定义」，按服务商文档勾选支持的档位，无需改代码。选「禁用调节」会隐藏档位选择器并省略强度参数，和明确发送关闭推理的 `none` 不同。
6. 模型设置中的默认强度与输入框的档位选择器同步，所有使用该提供方和模型的会话从下一轮起生效。选「跟随模型默认」会省略强度参数。设置保存在 `model.providers[].modelMeta[模型名].reasoning`，其中 `efforts` 缺省表示自动识别，空数组表示禁用，`default` 表示选中档位。兼容接口使用 `reasoning_effort`，自定义选项不会改变供应商协议。

### 自定义请求头

添加或编辑提供方时，点击「添加请求头」填写名称和值。同一提供方的模型列表获取、连接测试和模型调用都会使用这些请求头。每个提供方最多添加 32 个请求头。名称最长 128 字节，单个值最长 8192 字节，按 UTF-8 计算。名称不区分大小写，不能重复或覆盖鉴权、传输及平台保留的字段。

配置写入本机 `~/.zhuixun/settings.json`。API Key 和请求头值只存后端，不回传到界面，也不随设置导出。编辑时，保留同名请求头并将值留空即可沿用原值。要移除请求头，删除该行并保存。切换协议或地址需重新填写。

直连 OpenRouter、Vercel AI Gateway 或 Requesty 时，追寻会自动附带应用名「追寻」和官网地址 `https://consistent-k.github.io/ZhuiXun/`，供平台统计应用用量。平台可能公开展示汇总用量。其他端点不会自动附带这两项信息。

## 试试第一条消息

新建对话，把下面这段话发给追寻。

> 周六书店办读书会，24 人，预算 600 元。怎么让新读者愿意开口？请给出 90 分钟的流程表和逐项预算。

接着发「把方案整理成一页 Markdown 手册，按时间列出主持人和店员的分工」。如果出现工具审批，先核对写入位置。交付后可从文件卡片打开[分栏预览](features.md#会话工作面板)。

## 手动配置（可选）

运行时配置的真源是用户可写目录的 `~/.zhuixun/settings.json`（模型接入 + `env` 环境变量透传），**含明文 apiKey，请勿提交到版本库**：

在仓库根目录执行以下命令可复制示例文件。已有文件会保留。

```bash
# settings.json：模型 providers 与 activeModel + env 段（PORT、日志等）
mkdir -p ~/.zhuixun
cp -n settings.example.json ~/.zhuixun/settings.json   # 按需填写；模型配置也可在应用「设置」里填
cp -n .mcp.example.json ~/.zhuixun/.mcp.json           # 按需修改 MCP 服务命令与参数
```

两个文件都是可选的：不拷贝也能启动，模型在「设置 → 模型配置」里填，MCP server 在「能力中心 → 连接器」里增删（写回 `~/.zhuixun/.mcp.json`）。路径可用 `SETTINGS_CONFIG_PATH` / `MCP_CONFIG_PATH` 覆盖，二者均不进版本库。启动时 `config/bootstrap-settings` 把 `settings.json` 的 `env` 段注入 `process.env`（**已存在的真实环境变量优先，不被覆盖**），`.mcp.json` 内只写 `${VAR}` 占位符，运行时解析为对应的 `process.env` 值。

> 安全底线：`ZHUIXUN_DANGEROUSLY_SKIP_PERMISSIONS` / `API_AUTH_TOKEN` / `ALLOWED_ORIGINS` 等敏感键**不会**从 `settings.json` 的 `env` 段注入，必须通过真实环境变量 / CLI 提供。
