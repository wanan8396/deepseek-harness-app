# 本机历史首屏预览（DSH 0.3.0-rc.4）

## 范围

手机壳在本机官方网页显示“载入历史”期间，先显示最近可见消息的**只读文字快照**；官方会话同步到达后移除快照，由原 Chat 接管。原始 JSONL、完整上下文、模型、投影、分页、工具结果和所有操作权限均不改变。该功能减少再次打开时的空白等待，不声称加快完整会话准备或首次读盘。

- 首次使用/首次访问某个会话仍须等官方历史；成功显示过内容后才生成快照。
- 快照标明“上次内容 · 正在同步历史”和可能过时，不改变官方 loading、错误或发送按钮。
- 普通模式与恢复 profile 分开；不在电脑页、其他网站、iframe 或无应用 shell 的文档启用。
- DOM 的 `data-conversation-session` 必须与官方 `dsh.sessions.current` 一致；隐藏面板、工具结果、思考组、图片及未结算回复不进入快照。
- 最近 4 个会话，每会话最多 8 条、约 16K 字符；单条最多约 4096 字符（长文截短），总存储上限 96K UTF-16 code units，48 小时后不再展示。过期为逻辑失效，下次有效写入淘汰；不承诺到期或整页登出后立刻物理擦除。快照不代表完整消息。
- 纯文字以 `textContent` 恢复，不恢复 HTML、链接、脚本、事件处理器或工具操作；不新开原生 JavaScript channel。
- 仅使用 App WebView 的本机 origin 私有 localStorage，不外传，不写工作区或 Session 日志；清除 App/网站数据会清除快照。
- DOM 变动合并 350ms，普通采集间隔至少 1500ms并保留尾沿更新；未变化内容也受采集节流，最多每小时续期一次。前后台切换可强制补存最后一次可见内容。单条按 DOM Text 的有界前缀采集，限制节点与来源数量，避免先复制完整长正文再截短。选择器和可见性检查仍随已挂载窗口工作，不能将缓存容量上限当作端到端性能保证。存储损坏、超额或不可用时退回官方原行为。

## 后台返回

本机页原来即不因后台时长强制 reload，保持此行为。电脑页取消“后台超过 60 秒就整页 reload”，由官方客户端自动重连，保留页面、草稿和滚动；手动刷新、错误恢复和 renderer-crash 重新打开仍可用。不修改退出 App 时的引擎关闭策略，也不额外开启后台保活。

## 验证与边界

`tooling/test_web_history_preview.mjs` 测试缓存命中、同步替换、异常与容量、安全和生命周期；`app/test/web/history_preview_bridge_test.dart` 测试本机/电脑/普通网页、profile、origin 以及原生接线。新增 DOM 依赖纳入 `tooling/check_phone_anchors.py`，对官方已发布 rc.4 包检查。CI 同时运行既有 JS、Python、Flutter Lite 与 Android JVM 回归。

性能标记只记录 `dsh-app-history-loading`、`preview-visible`、`ready` 等阶段，不含 Session ID、消息或凭据。`window.__dshAppHistoryPreview.stats` 只提供计数。这里没有真实手机端到端加载时长的测量结果，不应以离线 JSON 解码或 fixture 测试替代真实 WebView 性能数据。

官方引擎和运行时 payload 保持 byte-identical；本次只变动手机壳资产与注入接线。覆盖安装不重置本机会话或 profile；安装行为本身不等于已验证过所有旧会话。
