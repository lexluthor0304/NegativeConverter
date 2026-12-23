# 桌面版自愿使用统计

用户可在「菜单 → 帮助与关于 → 使用统计」里选择是否分享统计。初次安装默认关闭，取消、按 Esc 和关闭说明框都不会开启统计。停用统计后全部显影和导出功能照常可用。

## 在 Cloudflare 查看

网站访问来源在 Web Analytics 的 Referer 维度查看。桌面版没有网页来源，使用 Workers Analytics Engine 的独立数据集 `nc_desktop_usage`。两组数不能相加来估算用户总数。

1. 部署带有 `DESKTOP_USAGE` 和 `DESKTOP_USAGE_LIMIT` 绑定的 Worker。正式版首次收到用户自愿发送的事件后，Cloudflare 才会创建数据集。调试版和本地测试不会产生线上记录。
2. 在 Cloudflare 的 Workers & Pages 中打开 `negative-converter-web`。进入 Metrics → Edit → Add panel → Build panel，选择 SQL。
3. 复制 [过去七天的分组查询](../cloudflare/desktop-usage.sql)，将 `<ACCOUNT_TAG>` 替换成当前 Cloudflare 账号的 Account ID。选择表格视图，确认返回的各列后保存为独立的桌面统计面板。查询中无需 API 凭据。

| 查询字段 | 来源 | 含义 |
| --- | --- | --- |
| eventType | index1 | start、develop、export 三种操作之一 |
| platform | blob1 | macos、windows、linux |
| channel | blob2 | standalone 或 mac-store |
| appVersion | blob3 | 只包含主版本、次版本和修订号 |
| eventCount | COUNT(*) | 当前分组的事件计数。发生采样时，Cloudflare SQL API 对支持的聚合函数应用采样权重 |

参见 [Cloudflare 面板设置](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/)、[首次写入与绑定](https://developers.cloudflare.com/analytics/analytics-engine/get-started/) 和 [SQL API 数据集与采样](https://developers.cloudflare.com/analytics/sql-api/datasets/)。

## 如何解读数据

- **start** 在用户同意后的当前运行中计一次，此后每次启动最多计一次。重载 WebView 和反复切换开关都不会重复计入同一进程。
- **develop** 在首次生成可用的显影结果时计一次。读取相机内嵌的预览图不会触发。首次显影结果可能被直接复用为最终画面。
- **export** 在第一次成功保存到磁盘时计一次。取消选择位置、写入失败、同一批的后续文件和再次保存不会增加次数。

这些计数只能表示自愿分享的用户在各次运行中的操作情况。应用不创建用户、安装或会话 ID，无法计算独立用户、按人跟踪留存或关联单次会话的多个事件。网络中断、退出、撤回同意、限流、采样与跨日运行都可能影响各组数量。公开接口能过滤浏览器请求和异常字段，无法证明一个请求一定来自正式客户端。请勿用这些计数结算费用。

## 数据边界

1. 桌面程序将同意标记 `desktop-usage-v1.opt-in` 保存在应用本机数据目录。缺失、损坏和非普通文件均视为未同意。更改收集范围时应更新标记版本并重新取得同意。
2. 原生层只接受两个固定的进度事件。程序内置 HTTPS 目标、系统、发行渠道和版本，只发送协议版本及上表四个分组字段。不会发送照片、路径、文件名、相机信息、用户标识、设备标识或网页 Cookie。
3. 发送在后台完成，四秒超时，禁止重定向和重试，不存储离线队列。关闭统计会中止尚在进行的发送。遇到保存错误时，当前进程停止统计，用户可重试关闭。已接收的匿名事件无法按人查找或删除。
4. Worker 的 `POST /api/desktop-usage` 接受最多 128 字节的紧凑 JSON。校验方法、请求头、字段、版本格式和系统与渠道组合。接口拒绝带来源、身份凭据、Cookie、压缩内容或查询参数的请求。
5. Cloudflare 在处理通信和限流时接收 IP 地址。边缘限流以 Cloudflare 提供的地址为键，每分钟最多允许 60 次请求。数据点中不写入 IP、User-Agent 或原始请求。Cloudflare 的[数据保留期为三个月](https://developers.cloudflare.com/analytics/analytics-engine/limits/)。
6. 浏览器、CLI、模拟桌面界面和移动端不启用这些命令。调试模式只保留内存开关，性能和设备测试构建不提供统计。桌面端不运行网页统计或广告脚本。

## 发布前复核

在仓库根目录运行以下测试。浏览器测试使用本地 Tauri 模拟桥和合成扫描件，原生测试使用临时目录和不联网的发送替身。

```sh
npm run test:desktop-usage
npm run test:rust -- --locked desktop_usage
npm run test:rust -- --locked --no-default-features --features mac-app-store desktop_usage
node negative2positive/api/_lib/desktop-usage.test.mjs
```

Cloudflare 的构建、绑定和本地请求检查见[运行手册](../cloudflare/README.md)。SQL 的本地 dry run 可检查请求形状。实际账号权限、数据集和面板结果需要在正式部署并收到首条自愿事件后核验。

Mac App Store 版本由 `scripts/build-mas.sh` 显式启用 `mac-app-store` 功能。Apple 的[隐私披露说明](https://developer.apple.com/app-store/app-privacy-details/)要求披露用户首次授权后持续收集的数据。发布前按实际包复核用于 Analytics 的 Usage Data → Product Interaction，并分别评估用户主动提交的反馈和网页广告。

Mac 和 iOS [共用同一条应用记录](ios-release.md)。[App Store Connect 的隐私答复](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/)覆盖该记录的所有平台。iOS 不发送桌面统计，复核时仍需包含 Mac 版的收集行为。网页中的广告脚本不随应用分发。

2026-12-18 已在 App Store Connect 发布并重新核对 Product Interaction，仅用于 Analytics，不关联用户身份，不用于跟踪。原有的照片或视频、客户支持仍用于应用功能。商店公开页面可能需要时间更新。
