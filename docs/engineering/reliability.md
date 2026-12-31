# 自动化、消息与配置的一致性约定

## 自动化执行

AutomationStore 独占触发点和台账的写入。只有真正改期、启停或显式立即执行才能改变调度意图。结果不明时优先避免重复产生外部副作用，可能需要用户核实并手动补跑。文本领取可以完成纯委派任务，不能抵消实际操作全部失败。

```mermaid
sequenceDiagram
    participant S as 调度器
    participant A as AutomationStore
    participant X as 执行器
    S->>A: claim 记录触发点
    alt 派发前中断
        A->>A: 撤销认领并保留触发点
    else 标记运行
        S->>A: markRunning 持久化
        S->>X: 执行
        alt 结算前中断
            A->>A: 标记停止并提示核实，不重放旧触发点
        else 收到执行结果
            S->>A: settle 按触发点结算
        end
    end
```

恢复和结算均保留用户在执行中提交的新计划。一次性任务结果未知时进入失败态，周期任务推进到未来。重复恢复不再改变已处理的台账。

## 渠道交付

模型流决定是否生成完毕，传输适配器决定是否确认送达。中断或出错的片段不能充当完整答复。已生成文本与外部送达分开记录，只有全部分片确认才能发布 reply。分片失败不重发整条消息。每次轮询与输入提示在正常、取消、失败三条路径释放资源。

```mermaid
sequenceDiagram
    participant C as 渠道核心
    participant M as 模型流
    participant T as 传输适配器
    C->>M: 请求回复
    alt error 或 abort
        M-->>C: 终止，关闭录制和输入提示
    else 完整回复
        M-->>C: 文本结束
        C->>C: 保存完整回复
        C->>T: 发送各分片
        T-->>C: 全部确认才发布 reply
    end
```

## 桌面镜像和配置

后端持有已落盘历史与任务状态，桌面保留草稿和在途轮次。列表更新后，下次使用空闲会话时同步历史与 Chat。并发恢复同一流只发一次请求，新轮次允许再次恢复。重连后局部订阅必须恢复。后台任务快照不能覆盖订阅后收到的更新。

```mermaid
sequenceDiagram
    participant U as 桌面
    participant H as 后端
    U->>H: 订阅事件并请求快照
    H-->>U: 新事件
    H-->>U: 较早的快照
    U->>U: 保留查询期间新到的变化
    U->>H: 激活已更新的会话，查询详情
    H-->>U: 历史
    U->>U: 核对实例和在途状态后更新
```

配置写入以 settings-store 为准。导入与手工编辑采用相同约束，保留有效绑定与本地凭据。环境变量空占位为待填写。网关能力按连接隔离。项目正文是真源，旧列表索引不得遮蔽已提交正文。连接器按字节限流并按完整字符解码。

## 修复复核记录

编号对应[首轮审查](./audit-2027-01-01.md)。表中的结果针对隔离测试数据，渠道未连接真实账号。

| 编号 | 核查结果和处理 | 回归入口 |
| --- | --- | --- |
| A1、A2 | 已运行任务中断后保留结果未知的记录。仅改标题不触发下一次执行，也不清除退避。 | [调度器](../../apps/backend/test/unit/automation-scheduler.test.ts)、[任务存储](../../apps/backend/test/unit/automation-store.test.ts) |
| A3 | 区分委派文本与实际操作。单纯领取文本可以成功，实际操作全部失败时不能通过验收。 | [无人值守轮次](../../apps/backend/test/scenario/automation-unattended.test.ts) |
| C1–C4 | 中断、错误、截断和缺少完成标记时不交付半截回复。核对平台确认、长文本分片和取消监听清理。 | [渠道交付](../../apps/backend/test/integration/channel-delivery.test.ts) |
| D1、D2 | 事件与列表更新都可使后台空闲历史失效。恢复去重只覆盖当前轮次。 | [会话实例](../../apps/desktop/test/chat-registry.test.ts) |
| D3 | 鉴权连接恢复后先补快照，再验证后续事件仍触发刷新。连续断线时共享重试，全部卸载后停止。 | [自动化重连](../../apps/desktop/test/automation-reconnect.test.ts) |
| M1、M2 | 导入清理失效的会话引用，保留有效引用。参数降级按连接摘要隔离，缓存一小时。 | [设置路由](../../apps/backend/test/http/settings.test.ts)、[模型提供方](../../apps/backend/test/unit/agent-provider.test.ts) |
| E1、E2 | 非法变量名使整批导入失败。空占位显示待填写，已有本地值继续保留。 | [设置路由](../../apps/backend/test/http/settings.test.ts) |
| S1 | 正文提交后索引写失败只记告警，避免创建方重试。冷启动扫描正文，下一次写入重建索引。 | [冷读与硬删除](../../apps/backend/test/integration/repository-cold-read.test.ts)、[项目改名](../../apps/backend/test/integration/project-permission-store.test.ts) |
| U1 | 标准输出和错误输出各自保留未解码的字节，逐字节拆分汉字和表情后仍可还原。 | [命令执行](../../apps/backend/test/unit/connector-command.test.ts) |
| G1 | 核对开发指令的链接关系和当前模型配置来源，移除过期排障建议。 | [开发约定](../../CLAUDE.md) |

另验后台任务状态。用临时用户目录启动隐藏 Electron 窗口，加载构建后的渲染进程、preload 和主进程防休眠处理逻辑，使用本地模拟服务提供任务快照和事件流。首次载入与任务运行中重载均观察到系统防休眠已启用，派发可取消的 `beforeunload` 事件时退出被拦截。断线期间结束任务后，重连取得空快照，两项保护都解除。[任务镜像测试](../../apps/desktop/test/session-runtime.test.ts)另覆盖快照迟到。该验证未操作原生退出对话框，也未让机器实际进入休眠。
