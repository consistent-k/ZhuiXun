# 追寻桌面版首次发布清单

[Desktop release 工作流](../.github/workflows/release.yml) 负责打包。手动运行只生成测试附件。只有推送版本标签才会创建草稿，公开发布需要维护者单独确认。

## 1. 核对候选版本

- [ ] 将准备变更合入主干。确认 [主干 CI](https://github.com/consistent-k/ZhuiXun/actions/workflows/ci.yml) 通过，记录待验收的完整提交 SHA。
- [ ] 核对 [桌面版本](../apps/desktop/package.json) 和 [更新记录](../CHANGELOG.md)。首次候选为 `2.0.0`，对应二级标题 `## [2.0.0]`。确认仓库尚未使用 `v2.0.0`。
- [ ] 确认 Actions 可使用 macOS 和 Windows runner。工作流用内置 `GITHUB_TOKEN` 创建草稿，只有发布任务申请 `contents: write`。构建无需模型密钥或个人配置。
- [ ] 如需本地预检，在仓库根目录执行 `pnpm install --frozen-lockfile` 和 `pnpm verify`。安装包不包含个人设置，测试模型接入时请在测试机单独配置。

如需在 GitHub 构建前本地复现，先在目标系统的仓库根目录运行以下两条命令。

```bash
pnpm --filter @zhuixun/backend bundle
pnpm --filter @zhuixun/desktop build
```

随后按系统选择一组命令。文件输出到 `apps/desktop/release/`。

```bash
# macOS Apple 芯片
pnpm --filter @zhuixun/desktop exec electron-builder --mac --arm64 --publish never
node apps/desktop/scripts/verify-release.mjs macos-arm64
```

```powershell
# Windows x64
pnpm --filter @zhuixun/desktop exec electron-builder --win --x64 --publish never
node apps/desktop/scripts/verify-release.mjs windows-x64
```

## 2. 手动试包

进入 [Actions → Desktop release](https://github.com/consistent-k/ZhuiXun/actions/workflows/release.yml)，点 **Run workflow**，选择 `main`。核对运行记录中的提交 SHA，确认和待验收版本一致。

工作流先校验版本说明并运行测试，再分别原生打包。使用 `--publish never` 禁止打包器直接发布。校验脚本检查应用归档、后端、ripgrep、安装包、差分文件和更新清单中的版本及摘要。两项打包任务均通过后，在运行页的 **Artifacts** 下载并解压两个附件。

| 附件 | 需要验收的内容 |
| --- | --- |
| `desktop-macos-arm64` | Apple 芯片 DMG、更新 ZIP、两个 blockmap、latest-mac.yml、SHA256SUMS-macos-arm64.txt |
| `desktop-windows-x64` | x64 Setup 安装版、portable 免安装版、Setup blockmap、latest.yml、SHA256SUMS-windows-x64.txt |

在解压目录内核对文件。macOS 使用 `shasum -a 256 -c SHA256SUMS-macos-arm64.txt`。Windows 使用以下 PowerShell 命令。

```powershell
Get-Content .\SHA256SUMS-windows-x64.txt | ForEach-Object {
    $expected, $file = $_ -split '  ', 2
    $actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256 -ErrorAction Stop).Hash
    if ($actual -ne $expected) { throw "校验失败 $file" }
}
```

## 3. 安装验收

使用干净的测试账户，关闭开发版，避免它占用端口或提供现成配置。当前 macOS 采用 ad-hoc 签名且未公证，Windows 未配置发布证书。校验和用于发现文件损坏，无法代替发布者签名。

- [ ] macOS Apple 芯片机打开 DMG，拖入应用程序，从 Finder 启动，检查系统提示、通知和退出后重开。
- [ ] Windows x64 分别验证 Setup 安装、开始菜单启动、卸载，以及 portable 单独启动和退出。
- [ ] 在两端完成首次引导，发送一轮对话，批准或拒绝一次工具调用，验证文件搜索、成果预览和重启后恢复历史。
- [ ] 确认版本显示正确。首次公开发布前更新源可能没有可用版本，不能据此判定自动升级已通过。升级链路留到有前后两个版本时实测。
- [ ] 任一平台安装、启动或校验失败，先修复并重新试包，暂缓推送标签。

## 4. 验收通过后才创建草稿

以下操作会触发正式构建。把示例中的 SHA 替换为已验收的完整提交，避免主干更新后误发其他代码。

```bash
git fetch origin main --tags
candidate="替换为已验收的完整提交SHA"
[[ "$candidate" =~ ^[0-9a-f]{40}$ ]] &&
    git merge-base --is-ancestor "$candidate" origin/main &&
    git tag -a v2.0.0 "$candidate" -m "追寻 v2.0.0" &&
    git push origin refs/tags/v2.0.0
```

标签构建会重新打包。下载 [Releases](https://github.com/consistent-k/ZhuiXun/releases) 草稿附件，按本次生成的清单重新验收，勿使用试包的校验和。核对发布说明、平台、文件名和版本后再点击 **Publish release**。不要将 Actions 外层压缩包作为安装包上传。

如果构建因网络等临时问题失败，可对同一提交重新运行失败任务。若需修改已打标签的代码，使用新版本并同步更新说明，避免覆盖已发布标签。

正式 Release 公开发布后，Deploy docs 工作流会自动从 main 重建官网。首页版本号和安装包链接取自 GitHub 最新正式 Release，不需要手动修改；若附件不完整，构建失败并保留当前官网。
