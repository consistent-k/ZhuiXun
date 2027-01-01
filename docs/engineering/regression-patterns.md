# 历史回归案例

按本次改动可能破坏的行为选案例。每条都给出可重复的操作和现有断言，PR 编号用于追溯。只记录经过验证的行为，评审建议本身不能证明缺陷成立。

## 任务与验收

- **旧查询覆盖新状态**。按 [编码清单](coding-checklist.md) 的时序图延迟查询结果，先确认停止，再放行旧响应。目标应保持停止。另测停止失败时仍显示运行中，以及新 SSE 到达后旧查询不能清空目标。见 [会话运行状态测试](../../apps/desktop/test/session-runtime.test.ts)。

- **跨轮遗漏未领取结果（#82）**。启动子任务后暂停审批，下一轮直接尝试交付。仍有未领取结果时必须阻止完成。再检查审查启动后发生写入、随后才领取审查结果的顺序，旧审查不能覆盖新写入。见 [目标验收测试](../../apps/backend/test/unit/goal-report.test.ts)。
- **只读成功掩盖实际操作失败（#86）**。对照纯调研成功与调研成功后发送失败。前者可以完成，后者必须报告自动化失败。不能仅凭存在一次成功调用判定整轮成功。见 [无人值守场景测试](../../apps/backend/test/scenario/automation-unattended.test.ts)。

## 网络和权限

- **排队期间权限或时限变化（#85）**。占满连接槽，再排队并撤销配置或取消请求。断言没有建立额外连接。另模拟 DNS 一直不返回，检查总时限到达后新请求能取得槽位。见 [网页请求集成测试](../../apps/backend/test/integration/platform-web-fetcher.test.ts)。

## 配置、凭据和日志

- **不同入口校验结果不一致（#88）**。通过创建、更新、导入分别提交与实际协议不匹配的默认推理强度。每个入口都应拒绝，且旧配置保持原样。见 [设置 HTTP 测试](../../apps/backend/test/http/settings.test.ts)。
- **临时切换连接丢失草稿（#92）**。在已有请求头的连接修改或删除一行，再切换协议和地址后切回。检查中间目标无旧凭据、最终提交保留编辑和删除意图。另测只有请求头时的警告。见 [连接表单测试](../../apps/desktop/test/connection-warning.test.ts)。
- **短标签污染日志（#92）**。同时保存短版本号和长凭据，检查普通日志可读、凭据仍被遮盖。另手改临时配置为无效请求头，断言不会发出请求且错误能指向配置。见 [请求头 HTTP 测试](../../apps/backend/test/http/model-headers.test.ts)。

## 如何更新

确认新模式后，写下最小触发顺序、应保持的行为和测试链接。同一根因补充新入口或新断言，避免逐条复制评审记录。测试迁移时同步更新引用。涉及凭据、用户数据和外部服务时仅用合成样例。

## 中断与恢复

- **外部动作与本地确认之间中断**。分别在领取、执行、发送部分分片后模拟中断。检查调用次数、任务状态和实际送达片段，不能用领取结果代替执行成功。见 [调度测试](../../apps/backend/test/unit/automation-scheduler.test.ts) 和 [渠道交付测试](../../apps/backend/test/integration/channel-delivery.test.ts)。
- **正文已提交但索引写失败**。只让索引替换失败，分别检查当前实例和重启后的列表，再放行延迟的旧读取。见 [冷读测试](../../apps/backend/test/integration/repository-cold-read.test.ts)。
- **重连漏掉事件**。模拟鉴权连接失败与恢复，分开统计快照补拉和后续增量。断线期间写入历史，保持窗口前台并重连，核对当前消息和后台缓存。让后发快照失败、终态事件早于先发快照返回，检查有效结果仍被采用，已结束任务不会重新出现。见 [会话补拉测试](../../apps/desktop/test/session-reconnect.test.ts)、[重连测试](../../apps/desktop/test/automation-reconnect.test.ts) 和 [任务镜像测试](../../apps/desktop/test/session-runtime.test.ts)。
- **失效事件早于本地保存确认**。让后台更新落在未完成的保存期间。确认后只释放同一空闲版本，保存失败或切回会话时保留副本。见 [会话缓存测试](../../apps/desktop/test/chat-registry.test.ts)。
- **等价表单输入触发重排**。在退避期间重新排序星期或修改 cron 空白，验证下次执行时间、退避和尝试次数不变，再实际改期验证调度更新。见 [自动化存储测试](../../apps/backend/test/unit/automation-store.test.ts)。
- **虚拟列表定位和恢复**。让跳转目标被钳制到底部，再增高末行，检查阅读位置不被拉走。主动回底后应恢复跟随。滚出虚拟窗口再返回，确认高亮绑定到新节点。见 [滚动交互测试](../../apps/desktop/test/transcript-controls.test.ts) 和 [Listy 集成测试](../../apps/desktop/test/transcript-listy.test.ts)。
