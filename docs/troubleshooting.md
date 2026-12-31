# 故障排查

[返回首页](../README.md) · [安装](getting-started.md) · [使用](features.md) · [扩展](skills.md) · [权限](permissions.md) · [开发](development.md) · [排障](troubleshooting.md)

先确认问题出现在应用启动、连接本机服务，还是请求模型时。分享日志前请移除密钥、会话内容和本机路径。

## Electron 启动失败

```bash
pnpm --filter @zhuixun/desktop exec electron --version   # 确认 Electron 二进制已下载
# 若缺失：pnpm rebuild electron（下载对应平台运行时）
xcode-select --install                                        # 安装 Xcode Command Line Tools（macOS）
```

## 后端服务无法连接（前端提示连不上 localhost:31001）

```bash
curl http://localhost:31001/health    # 检查后端是否运行（应返回 ok / degraded）
# 后端跑在 Electron 主进程内：确认 Electron 已启动，且 apps/backend/dist/server.js 已 bundle
# 单独调试后端：在 apps/backend 手动 pnpm dev（tsx）
# 查看端口占用：lsof -nP -iTCP:31001 -sTCP:LISTEN
```

若 31001 已被占用，后端可能已顺延到其他端口。请参阅[服务地址](development.md#服务地址)。

## 流式接口报错只显示 "An error occurred."

开发模式下可查看详细错误，生产版请查看后端日志。检查「设置」或 `~/.zhuixun/settings.json` 中 LLM API Key 是否正确，以及 `/health` 的 `mcp` 字段是否为 `ok`/`degraded`。

## WebFetch 代理

在「设置 → Web 访问」填写可信 HTTP(S) 代理地址（无用户名和密码）。代理模式仅访问 HTTPS 443 端口。允许列表留空时不限制目标域名，填写后仅允许匹配的域名（支持 `*.example.com`）。禁止列表优先，每次重定向都会重新检查。

客户端会拦截已知本地域名和非公网 IP 字面量。目标域名由代理解析，可兼容本机 Fake-IP，但客户端无法核验代理实际连接的 IP。请仅使用能拦截内网和云元数据地址的可信代理。

例如，AI SDK 定时检查可填写 `registry.npmjs.org` 和 `raw.githubusercontent.com`。保存后可在同一页面测试 URL。代理地址属于本机配置，不参与导入导出。

代理留空时优先直连并固定已校验的公网 IP。macOS 上，如果 HTTPS 目标解析到合成地址，WebFetch 会核对虚拟网卡、DNS 和本机代理监听进程的代码签名。当前支持 Clash Mi 系统扩展的默认混合端口（IPv6 回环 `[::1]:7890`）。无法匹配时继续拒绝非公网地址，不扫描其他端口。其他代理或自定义端口可手动填写，手动配置优先。
