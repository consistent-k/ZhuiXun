# 长会话阅读

完整消息和轮次来自 ChatMessagesContext。Listy 独占滚动容器和行高测量，ChatTranscript 管理定位请求、贴底与会话阅读位置，导航条只保存预览状态。不开新请求，不改消息、审批或持久化契约。

三轮起、内容溢出且聊天容器宽度至少 888px 时，在正文左侧 24px 处显示提问导航，预览向右展开，按可用高度合并连续轮次，每个提问可达。跳转暂停贴底，主动回底或新提问恢复跟随。搜索定位优先于缓存，目标被回滚时丢弃失效位置。切换会话只记首条可见消息 ID 和相对偏移，最多 50 份。

有 10 个或更多刻度时，每第 5 个刻度加长，按屏幕上的刻度计数。当前轮与悬停状态优先。预览和刻度之间保留 8px 可交互间距。定位只高亮提问气泡，减少动态效果时跳过动画。

```mermaid
sequenceDiagram
    participant Entry as 搜索/审批/导航
    participant Chat as ChatTranscript
    participant List as Listy
    Entry->>Chat: 目标消息 ID
    Chat->>Chat: 暂停跟随，替换旧定位
    Chat->>List: scrollTo(key)
    List-->>Chat: 目标行挂载并测量
    Chat->>Chat: 核对仍为当前目标后高亮或聚焦
    Chat->>Chat: 切换会话时保存阅读位置并取消观察
```

验收覆盖万条混排历史首开与跳转、滚动离底后流式增长、切回会话、长回复内检索、审批定位和回滚后旧目标失效。
