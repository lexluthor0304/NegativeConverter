# 网页版 Google AdSense 广告

正式网站每页最多请求一次手动展示广告。读者可以在隐私页同时关闭编辑器和指南广告，偏好保存在当前浏览器中。

- [编辑器](../cloudflare/studio-display.js)在照片处理完成后，将广告放在工具和操作按钮之间。可以放广告时，顶栏从打开照片起就高 55 CSS 像素、工具靠左紧跟文件名，广告到达或撤下都不会移动按钮。要求窗口宽度至少 1100 像素、主要指针精确，且工具与操作按钮之间实际能空出至少 432 像素，两边各留 56 像素；不够时先把“整卷”和“添加照片”两个按钮收成图标（顶栏类名 `tight`），文件名仍不足 110 像素时才隐藏文件名（`bare`），需要读到的片帧提示和失败状态、以及“隐藏边框”按钮移到照片左上角。导出进度出现或空间不足时移除广告，本次页面访问不再请求。
- [10 篇独立指南](../cloudflare/guide-ads.js)在页脚和所有链接之后展示广告，随页面自然滚动。

| 项目 | 设置 |
| --- | --- |
| 发布商 | `ca-pub-1069480025527043` |
| 手动广告位 | `6608793497` |
| 尺寸 | 固定 320 × 50，指南内容区至少 352 CSS 像素宽 |
| 加载 | 编辑器就绪或指南页脚距视口不足 240 像素时，页面可见才异步请求 |
| 标识 | Advertisements |
| 投放 | 通过 `data-privacy-treatments="disablePersonalization"` 请求关闭广告个性化 |
| 用户选择 | 隐私页的“在此浏览器中隐藏编辑器和指南页的广告”开关，仅在本机保存一个布尔偏好 |

## 展示范围

- 中日文介绍页、下载、关于、隐私、桌面应用、移动应用、命令行、开发服务器以及普通静态构建均不加载真实广告。运行 `npm run dev:web` 后在本地打开照片可以看到同尺寸的“广告示例”。没有新域名、弹窗、插屏、吸底条、自动刷新、预连接或引导点击。
- [Worker](../cloudflare/worker.js) 先处理根路径和列出的十条指南路径，因此这些指南会增加 Worker 请求量。只有正式域名且满足地区和请求条件的页面，才会由 HTMLRewriter 在对应页面插入编辑器模块或[指南模块](../cloudflare/guide-display.js)。含有模块的响应为 private, no-store，避免跨地区复用。
- 编辑器保留 COOP same-origin。在符合展示条件且客户端提示明确为桌面 Chromium 137 及以上时，编辑器文档使用 [Document Isolation Policy](https://developer.chrome.com/blog/document-isolation-policy) 的 isolate-and-require-corp 模式，保持共享内存可用并允许跨域广告框架。其他浏览器和工作线程继续使用 COEP require-corp，可能拦截第三方广告框架。广告脚本与编辑器同页运行，接入代码不向它传递照片、文件名或处理参数。只有插入模块的纯阅读页使用 COEP unsafe-none 以兼容跨域广告框架。这些页面同时禁用相机、麦克风和定位。未达到展示条件时，模块不会发出 Google 请求。
- 读取 Cloudflare 的地区元数据。欧洲经济区、英国、瑞士和无法确认地区的请求暂时不投放。启用这些地区前，应复核[Google 的同意管理要求](https://support.google.com/adsense/answer/13554116)和适用的同意流程。关闭个性化后仍可能涉及 Cookie，详见 [Google 广告隐私设置](https://support.google.com/adsense/answer/7670312)。
- 尊重 GPC、DNT、节省流量和本地关闭偏好。被嵌入、离线、存储不可读、窗口过窄或指南页缺少 IntersectionObserver 时跳过。广告加载失败不弹提示，也不影响指南导航。Google 明确返回 [unfilled](https://support.google.com/adsense/answer/10762946) 时移除广告区域。
- 标签与内容分开，尺寸固定，不裁切广告。页面不会观察或记录广告点击。发布前参照 [Google 广告展示位置政策](https://support.google.com/adsense/answer/1346295)检查真实广告与链接之间的间距。

## 上线前需要核对的 AdSense 选项

1. 在 AdSense 检查该网站的[自动广告](https://support.google.com/adsense/answer/9305577)和实验设置。若主站正在使用自动广告，优先对 Negative Converter 添加[整段网址排除](https://support.google.com/adsense/answer/9262311)，核对该子域名的预览，保留主站设置。特别检查锚定广告、插页、侧栏和自动新增的文内广告。
2. 用手机预览，检查[移动广告尺寸优化](https://support.google.com/adsense/answer/9139818)。代码已给广告单元设置 320 × 50 固定父容器，无需为了预览修改全账号选项。
3. 2026-12-18 核对 [tokugai.com/ads.txt](https://tokugai.com/ads.txt) 时已有相同的 Google 发布商授权记录。根据 [Google 的子域名规则](https://support.google.com/adsense/answer/9785052/ads-txt-faqs)，同一卖方和发布商沿用根域名配置。
4. 在获准部署后，核对真实投放和隐私参数。核对编辑器仅在照片就绪后请求一次广告，导出时让出空间，检查第三方框架是否受到跨域隔离限制。禁止通过点击自己的广告进行验证。广告是否填充取决于 Google 和访问者环境。

## 本地验证

使用 [Cloudflare 运行手册](../cloudflare/README.md) 中的本地命令。测试通过 Miniflare 加载真实构建、静态资源和响应头，模拟地区信息并拦截浏览器的所有外部请求。模拟广告覆盖有填充、无填充和脚本被拦截三种结果。

- 使用合成 PNG 验证编辑器的跨域隔离、窄窗口和本地隐藏偏好。检查宽屏顶栏尺寸、按钮位置、广告间距和缩放后不重复请求。
- 逐篇比较 10 篇指南加载前后的正文与页脚尺寸和位置，确认广告完整显示，与最后一个页脚链接至少间隔 48 个 CSS 像素。测试覆盖 352、360、390 和 1200 像素宽的视口，并验证 320 和 351 像素宽时跳过请求。
- 验证上下滚动不会重复加载、三种语言的隐私设置一致，浏览器隐私信号生效。让广告请求一直等待，确认读者仍能通过页脚打开隐私设置。在 cloudflare 目录设置 `NC_GUIDE_SCREENSHOTS` 并运行 `npm test` 可以保存截图。
- 指定 `NC_TEST_BEACON_FILE` 为公开的 Cloudflare 统计脚本的本地副本，测试还会从外部模拟站点打开指南、显示广告并核对拦截的访问报告。只应计一次访问，来源与浏览器实际提供的值一致。浏览器隐去来源时，测试不补填来源。

## AMP 代码留存

现有 16 个入口都是标准 HTML。线上构建只加载普通 AdSense 代码。以下是同一广告位的 [AMP 组件](https://amp.dev/documentation/components/amp-ad/) 版本，留给未来的 AMP 文档使用。不要在同一页面叠加两种实现。

```html
<script async custom-element="amp-ad" src="https://cdn.ampproject.org/v0/amp-ad-0.1.js"></script>
<amp-ad layout="fixed" width="320" height="50" type="adsense"
        data-ad-client="ca-pub-1069480025527043"
        data-ad-slot="6608793497"></amp-ad>
```
