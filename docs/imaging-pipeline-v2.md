# 第二轮影像架构升级

2026-12-18 · `feat/imaging-pipeline-v2` · 本地验证 · [新增广告与桌面统计复测](#指南广告与桌面统计)

本轮基于[第一轮中性轴引擎](architecture-review-2026-12-18.md)的 `2b0932eb`。新导入和重置时，彩负默认选择「中性轴」。已保存的显式选择仍然有效，旧配方保留兼容路径。标准模式可以用来对照。工作区、批量处理和本地 CLI 继续共用引擎。

## 在本机试用

在仓库根目录执行 `npm ci`、`npm run dev:web`，打开终端给出的本地地址。按以下顺序可以验证几个容易混淆的行为。

1. 导入有橙色片基的整张负片，再试一张裁掉片边的底片。看识别置信度。已知片种时可选彩负，选取未曝光片基可以覆盖自动估计。
2. 在同一张片上切换中性轴和标准模式，检查灰墙、阴影、中间调、高光和本来有颜色的物体。用同卷匹配时分开不同片种、冲洗批次和翻拍光源。场景平衡、参考配置和修复仍按需启用。
3. 打开大幅 RAW，预览出现时可以先调色。立刻导出一次，再等全尺寸就绪后导出。两次都应使用完整原图。手动裁切、跳到别张再回来和撤销也应保留相应编辑。
4. 选择 16 位 PNG 或 TIFF 时可指定输出 ICC。在有色彩管理的查看器里比较，查看文件的位深、尺寸和嵌入配置。
5. 从相同开发地址打开 `/blind/`。将同一批底片的各软件输出分目录载入，或用本地样片盲测。完成评分后再揭晓身份。比较页不会打包进线上站点。

## 各层负责什么

| 目录 | 职责 |
|---|---|
| `runtime` | 共享内存能力、缓冲区所有权、推理运行库入口 |
| `silvercore` | 密度、响应曲线、通道统计、16 位像素运算 |
| `pipeline` | 调用转换引擎、整卷分析、几何处理、GPU 选择 |
| `analysis`、`render` | 片种、片基、片窗、片边检测，以及显示缩放和几何分块 |
| `codecs`、`inference` | 扫描件与 RAW 解码、导出编码、语义分析和修复 |
| `workers` | 线程边界、消息协议和资源释放 |
| `app` | 编辑器状态、配方迁移、导入、相机、裁切、批处理和界面交互 |

[`architecture.test.mjs`](../negative2positive/src/architecture.test.mjs) 用 Vite 解析导入、再导出和字面量动态导入，检查 185 个影像模块和 168 个编辑器与 UI 模块的依赖方向及静态循环。影像层不能导入编辑器，业务模块也不能通过导入应用入口间接启动 Studio。测试用的历史实现与运行代码分开。跨线程的 URL 和运行时计算的模块路径还需要构建和浏览器测试覆盖。

`main.js` 从 35,570 行减到 24,995 行。编辑器状态、配方校验、相机扫描、片边检测、全尺寸 RAW 调度、批处理、单帧显影、显示上下文、裁切手柄和滑块等已有独立模块。主文件仍负责切换照片、协调历史和工具，以及部分界面事件。

### 切图与异步操作

- [胶片预设](../negative2positive/src/app/filmPresetSelection.js)在加载完成后核对照片、编辑版本和最近一次选择，再一次性写入参数。浏览器测试在切图期间暂停预设加载，检查下一张的饱和度、阴影和撤销记录。再次明确选择预设仍然生效。
- [自动白平衡](../negative2positive/src/app/whiteBalanceSession.js)在全尺寸图上重放先前测量时，沿用当时的裁切和镜头参数。新灰点、中性轴或更新的分析输入可以取消尚未写入的结果。回归用例包括在 24 mm 和 105 mm 设置之间切换，以及切换前后保持相同裁切。
- [镜头校正](../negative2positive/src/app/lensProcessing.js)在异步加载和重映射后检查照片是否仍有效。切换后，旧任务的成功或失败都不能改写新照片的状态。最多缓存 12 组映射，总计不超过 128 MiB。超过上限的单组映射只供当前处理使用。这个上限不包括编辑器为笔刷定位保留的映射或[历史缓冲](../negative2positive/src/app/historyMemory.js)。
- [GPU 预览](../negative2positive/src/app/gpuPreviewInputs.js)只采用最近请求的查找表，旧表返回或失败都不会挤掉新选择。同一执行环境内的并发请求共用一次下载与预计算。五份 32³ RGB 表都检查长度，失败后可以重试。

## 彩负去色罩

- 保留手动片基优先。紧裁照片缺少可靠片边时，从稀疏网格找互相支持的橙色片基候选。片窗检测利用片孔和连续边界。低置信度结果保留复核提示。
- [密度响应](../negative2positive/src/silvercore/analysis/densityResponse.js)在片基补偿后逆转 sRGB 传递曲线，用 `−log10(T)` 估计相对密度。这里的透射率来自工作空间像素。它只能估计通道间的相对关系，不能代替标定过的密度计。背景可参阅 [Kodak 感光测量手册](https://www.kodak.com/content/products-brochures/Film/Basic-Photographic-Sensitometry-Workbook.pdf)。
- 将 16 位数据按绿色通道划分为 64 个区间。用稳健拟合、交错区间验证和单调约束在简单线性修正与非线性响应之间选择。曲线保存在 `channelData.densityResponse`，65 个节点进入现有查找表。预览、全图、分块处理和配方重放共用这一表示。
- 中性样本太少、亮度范围过窄或不能解释某个通道时，拒绝不可靠的拟合。严重偏色的回退路径另检查色度协方差和各明度段的通道分布，限制对场景原色的修正。少量证据从回退结果逐渐过渡到拟合结果。
- [整卷估计](../negative2positive/src/silvercore/analysis/neutralAxis.js)要求至少三帧相容的样本。每段需要多帧支持，使用中位数和多数一致性剔除离群点。至少六段有效才继续。保存摘要数据，避免为估色长期保留各张全图。

### 怎么理解合成测试

在两个本地工作树之间运行 `node scripts/bench-density.mjs /path/to/reference`。参考版本为 `2b0932eb`。五种片基、三种染料响应、四种画面主色、两种位深共 120 组，灰阶位置已知。检测和彩负转换分开计分。

| 指标 | 参考版 | 本轮 |
|---|---:|---:|
| 自动片种识别为彩负 | 47 / 120 | 114 / 120 |
| 16 位输入的灰阶平均通道差 | 42.124 | 0.666 |
| 8 位输入的灰阶平均通道差 | 43.847 | 1.944 |

灰阶指标固定彩负、自动片基、内缩 10%，取每个灰阶像素的 `(max(R,G,B) − min(R,G,B)) / 257`，以 8 位等效码值表示。每种位深 60 组。六例弱琥珀色样本仍被判为正片。共 73 例标为低置信度，包含判对的样本。低灰阶残色不等于整体色准、肤色或审美偏好。

### 实拍负片与盲测

下列原片来自 Play Raw，按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 在本地处理。对比图是经翻转、调整、裁切、缩放或重新编码的派生作品。保留作者、来源与相同许可。仓库没有提交原片或生成的对比图。

| 原片讨论和作者 | 三个浏览器按默认设置导出的尺寸 |
|---|---:|
| [Joachim Braun，林间车辆](https://discuss.pixls.us/t/negadoctor-color-negative/43472) | 6032 × 4032（保留全图） |
| [Hans Petter，岸边岩石](https://discuss.pixls.us/t/negatives-and-color-profiles/20293) | 5314 × 3546 |
| [Gustavo Adolfo，Bumba Meu Boi](https://discuss.pixls.us/t/negative-bumba-meu-boi/16916) | 3529 × 2306 |
| [Gustavo Adolfo，山景人像](https://discuss.pixls.us/t/deeply-messed-up-negative/16778) | 3370 × 2220 |

自动片种识别从 2/4 提升到 4/4，其中一张仍提示低置信度。片窗缩略图改用固定小数点双线性采样。第一次没有候选且四边橙色遮框证据充分时才重试面积平均，避免覆盖已有裁切。详见[裁切回归记录](auto-frame-regression.md)。

`node scripts/studio-export-proof.mjs /path/to/play-raw` 通过浏览器导入、显影和下载 JPEG，比较画面中心 80% 的预览与导出 RGB 分位数。四张图在三个浏览器内共 12 次导出，尺寸逐张相同。第 10、25、50、75、90 百分位与预览的最大差值，Chrome 为 4，WebKit 为 5，Firefox 为 8，单位为 8 位通道码值。这里测的是预览一致性。四张都用于开发，缺少参考正片和色卡。第二张的岩石阴影还有些偏蓝。第一张保留原图，部分画面边缘仍有片框，精确取景需要人工复核。

`npm run blind:set -- /path/to/reference /path/to/play-raw --studio` 生成 12 组本地对比。样片文件名与归属见[样片清单](../scripts/blind-film-samples.mjs)。支持 2 至 4 个来源、逐组随机排序、同步放大、平局、跳过、笔记及 JSON 和 CSV 导出。

- 4 组走 Studio 完整流程，记录同一原片的旋转、镜像、裁切位置和导出尺寸。山景人像在旧版保留 4386 × 2920，新版裁到 3370 × 2220。该组按各自比例显示全图，仅比较自动取景，单独计分。
- 5 组在相同输入上比较去色罩和反相，另有 3 组合成图。两版在 `store-negative.jpg` 上生成完全相同的文件。所有候选文件逐字节相同的组会保留投票记录，在揭晓后标出，排除在偏好统计之外。自选照片也有这项检查。文件编码或元数据不同但看起来一样的图片仍由评审判断。
- Chrome、WebKit 和 Firefox 分别验证 12 组基础对照，以及加入下文的跨软件对照后的全部 16 组，后者共核对 32 项文件哈希。揭晓前隐藏来源，揭晓后可导出结果。自动测试逐组选择跳过，没有模拟个人偏好。

要比较 Negative Lab Pro、FilmLab、Grain2Pixel，需要另行提供它们对同一批原片的输出。建议按整卷隔离新样本，统一裁切、分辨率和输出色彩空间，记录各软件版本及手调时间，再分别评价灰阶、肤色、细节和偏好。本轮没有取得这些软件的实测排名。

### 与 RawTherapee 做同底片盲测

本机另有 RawTherapee 5.13。用[随附的 Film Negative 预设](https://github.com/RawTherapee/RawTherapee/blob/5.13/rtdata/profiles/Film%20Negative.pp3)在上述 4 张原片上增加一组跨软件对照。普通安装、构建和转换都不需要 RawTherapee。它的[负片工具指南](https://rawpedia.pixls.us/film_negative/)还介绍了中性点取样与手动白平衡。本轮比较双方未手调的结果，不能推断两款软件经人工校准后的画质。

1. 用同一份 LibRaw 输出 16 位 sRGB，长边缩至不超过 2100 像素，四边各去掉该边长度的六分之一（向下取整），写出带 sRGB ICC 的 16 位 PNG。保留中央区域的目的是排除片框。四张使用同一规则。
2. 从同一份 PNG 读取像素。Negative Converter 选定彩负、中性轴、自动片基、分析内缩 10%。RawTherapee 从空白的本地设置目录启动，以 [CLI](https://rawpedia.pixls.us/command-line_options/) 应用一个预设，不加载原片旁的配方。
3. 核对输入像素、转换后配置中的负片开关、输出尺寸、16 位样本和 ICC。检查绿通道输入与输出的协方差为负以发现反相未生效的问题。此检查不代表色准。样片的筛选和参数不会依据这一数值排名。
4. 加上 `--rawtherapee` 后有 16 组，打开 `/blind/?set=software` 可只看 4 组跨软件对比。逐张打乱 A、B，投票后揭晓。导出记录包括来源版本、共同输入、成片和预设的 SHA-256。

四张共同输入的输出对中，按线性亮度中位数之比取以 2 为底的对数，绝对差分别为 2.13、2.03、1.19、3.59 挡（按上表顺序）。两套默认设置的明暗差别足以影响颜色判断。没有标准曝光参考，无法据此判定哪套更准确。

建议先用原样对照看整体效果，再用 `/blind/?set=matched` 独立评估颜色。第二轮默认选「颜色自然」，不重复计入 16 组总表。两轮使用同一组成片，文件指纹完全相同。三个浏览器都能从带有中文、日文和空格的两个子目录中按文件名配成四对，检测到明显不同的长宽比时禁止投偏好票。

[亮度对齐](../negative2positive/blind/luminance.js)在 ICC 转换后计算线性 sRGB 相对亮度 `0.2126 R + 0.7152 G + 0.0722 B`，记录 16 位中位数。只将较亮一张预览的三个线性通道等比调暗到较低的中位数，保留原始文件和各自的反差曲线。不同区域的亮度仍可能不同。只在揭晓后显示调整量（EV）。JSON 中的 `medianY` 和 `previewGain`、CSV 中的 `median_y16` 和 `preview_gain` 可复算显示条件。

```sh
NC_RT_FILM_PROFILE='/Applications/RawTherapee.app/Contents/Resources/share/profiles/Film Negative.pp3' \
npm run blind:set -- /path/to/reference /path/to/play-raw --studio --rawtherapee
```

默认调用 PATH 中的 `rawtherapee-cli`，也可设置 `NC_RT_CLI` 为可执行文件的绝对路径。本机预设 SHA-256 为 `0abdb3cac60cd4445eea46b2b2dbd14fc55c37e8a5ac8256f1452021d50384d2`。程序只处理样片清单中的四个已校验文件。

## RAW 导入、片边和内存

[两阶段导入](two-stage-raw-import.md)默认考虑至少 4,000 万像素的 CFA 马赛克 RAW。先核对内存预算、解码器占用和相机类型，预算不足时降低并发或只做精确解码。未知格式仍有文件大小判断。LinearRaw 已去马赛克，直接走完整解码。

- 第一阶段用 16 位传感器数据生成可编辑正像。半尺寸仍大于 800 万像素时，在打包前再合并 2 × 2。保留真实尺寸和变换关系。若全尺寸先完成，取消预览。超时或预览失败不阻止全尺寸完成。
- 第二阶段读取完整传感器和片边信息。导出等待精确解码。手动设置优先，跨照片切换会清除上一张相机的 EXIF。动态范围建议只针对最终图。共享 16 位原图时，允许尚未显示的 8 位副本转移至检测线程再归还，异常时可以重新生成。活跃编辑帧继续保留自己的缓冲。
- [全尺寸控制器](../negative2positive/src/app/fullResolution.js)让同时等待的导出、整卷分析和修图操作共用一次重试。若再次失败，这批请求一起返回错误。用户后续操作仍可重试。切换照片后即使解码器还在退出，等待中的操作也会停止。
- 在 macOS 上复测 Playwright WebKit 27.2 时，使用多线程 LibRaw 的 7 轮中有 5 轮页面进程退出，日志停在 JavaScriptCore 的 WASM 编译线程。相同 DNG 的单线程对照 7 轮都通过。修复后连续 8 轮检查实际请求的模块，三种路径共 24 次 PNG16 导出的解码像素哈希一致。[运行时](../negative2positive/src/codecs/librawRuntime.js)对报告 `Version/27.2` 的 WebKit 选用单线程 LibRaw，保留共享图像缓冲和两阶段预览。其他引擎沿用原先的线程策略。此项针对一次可复现的兼容问题，尚未确定上游根因。浏览器判断也纳入了显示预览缓存的指纹，以便改变策略时刷新旧缓存。全尺寸解码可能变慢，以下 Chrome 数据不能外推到 Safari。
- 片边分析用 766 桶的整数直方图保留原有分位数。对二值字模用错位像素数推算相关系数上界，只有全部位置都达不到 0.90 才跳过。实际识别仍要求 0.94。对 6,000 行随机文字与噪声逐一核对，保留了所有可能匹配。OpenCV 标量和 SIMD 两个版本各核对 48 组，识别结果、年份、帧号和分数与穷举一致。
- 对 Apple DNG 优先检查 CFA 或 LinearRaw 子图，避免把内嵌 JPEG 当作原图。用 [raw.pixls.us](https://raw.pixls.us/) 的 iPhone 6s Plus、XS 和 12 Pro 文件（915、3372、4264）复测。前两张从 852 × 640 的 8 位预览恢复到 4032 × 3024 的 16 位解码，第三张在 3024 × 4032 保留 16 位。三张解码数据的 SHA-256 各自匹配直接调用 LibRaw 的结果。这里的 16 位指解码缓冲的位深。

### 与本地基线交替测量

Apple M5 Pro，24 GiB 内存，Chrome 159，DPR 2。参考提交 `fa27e053` 已升级运行库，尚未切换两阶段导入策略。使用同一版本的基准脚本，在彩负模式从文件选择事件开始计时。表格按次序给出参考版与本轮的中位数。首张正像、编辑器可交互和完整原图可用是三个时间点。峰值是浏览器渲染进程的采样值。

| 样本 | 首张正像 ms | 可交互 ms | 全尺寸 ms | 峰值 MiB |
|---|---:|---:|---:|---:|
| [Sony ILCE-7RM4](https://raw.pixls.us/getfile.php/3480/nice/Sony%20-%20ILCE-7RM4%20-%2014bit%2014bit%20compressed%20%283:2%29.ARW)，61 MP | 2918 → 1444 | 3883 → 2450 | 3883 → 4070 | 2938 → 2434 |
| [Leica M10-R](https://raw.pixls.us/getfile.php/7853/nice/Leica%20-%20M10-R%20-%2016bit%20compressed%20%283:2%29.DNG)，41 MP | 2736 → 1382 | 3960 → 2771 | 3960 → 4051 | 2124 → 1768 |
| [Sigma fp L](https://raw.pixls.us/getfile.php/6949/nice/Sigma%20-%20fp%20L%20-%2014bit%20%283:2%29.DNG)，60.5 MP | 4221 → 1882 | 6384 → 2503 | 6384 → 5982 | 2494 → 2467 |
| 合成 CFA DNG，60 MP | 2882 → 1575 | 3639 → 1973 | 3639 → 3218 | 3529 → 2991 |

三张相机 RAW 来自 [raw.pixls.us 的 CC0 样本库](https://raw.pixls.us/)，按公开清单核对 SHA-256。它们是普通场景，用于测量性能，不能评价去色罩效果。每份文件在参考版和 `34fb3af8` 间交替测试五轮。新版三台相机共 15 次首张正像在 1.23 至 1.95 秒之间，按机型计算的中位数下降 49.5% 至 55.4%。三台相机的可交互时间分别缩短 36.9%、30.0% 和 60.8%。Sigma 的片边阶段从 888.5 ms 降至 73.8 ms。

Sony 和 Leica 的全尺寸原图分别晚了 187 ms 和 91 ms，Sigma 提前 403 ms。较早的 `24a7d5e4` 五轮测量中，首张正像时间下降 47.7% 至 59.4%，Sony 全尺寸就绪提前 63 ms，Leica 晚了 215 ms。另一次三轮测量中，Sigma 峰值增加了 61 MiB。完整解码耗时和内存峰值没有稳定的全机型改善。设备负载、镜头参数、压缩方式、存储与并发策略都影响实际表现。

```sh
npm run bench:interactive -- --compare fa27e053 34fb3af8 --scenarios s1 \
  --fixture synthetic-60mp-cfa.dng --film-type color --dpr 2 --reps 5 --no-profile

NC_PERF_RAW_DIR=/path/to/samples \
NC_PERF_RAW_FILES='["cc0-3480.arw","cc0-7853.dng","cc0-6949.dng"]' \
npm run bench:interactive -- --compare fa27e053 34fb3af8 --fixtures real \
  --scenarios s1 --film-type color --dpr 2 --reps 5 --no-profile
```

[基准说明](performance-benchmark.md)列出内存保护、报告和计时定义。`npm run test:promotion` 对同一合成 DNG 走单阶段、共享和非共享两阶段，在三种浏览器中确认 16 位 PNG 解码像素相同。

在 `34fb3af8` 的 Chrome 测试中，三张相机 RAW 各通过七个场景，覆盖预览交接、预览期间导出、裁切、解码失败后重试、切图、整卷分析和复用预读。预览时点击导出，8 位和 16 位 PNG、16 位 TIFF、JPEG、DNG 五种结果都与单阶段完整解码匹配。复测时使用样片的绝对路径。

```sh
SAMPLES=/path/to/samples
TWO_STAGE_SCENES=settle,during,crop,failure,leave,roll,adopt \
TWO_STAGE_PARITY_FILES="$SAMPLES/cc0-3480.arw:$SAMPLES/cc0-7853.dng:$SAMPLES/cc0-6949.dng" \
node scripts/smoke-test.mjs --two-stage-only
```

### SilverFast 扫描底片

部分 SilverFast DNG 同时有小尺寸主图、彩色预览、红外图和全分辨率线性 RGB 图。LibRaw 白平衡可能掩盖橙色片基。现在只在普通检测会判为“无色罩”且 [DNG 和原始扫描设置](../negative2positive/src/codecs/silverFastDng.js)明确标识彩负时，才把识别结果改为中等置信度的彩负。手动指定、DX、片边和黑白证据优先。相机翻拍文件的整卷投票可以先于同批扫描件打开。首次读取这张 DNG 时会检查自己的文件头，即使期间保存过项目。旧配方有明确选择时沿用原来的解码模式。

[蓝通道处理](../negative2positive/src/silvercore/util/scannerBlue.js)只在新识别的扫描彩负上启用。样本和有效范围要足够，红、蓝与绿的相关系数均至少为 0.6，蓝通道的 5% 到 95% 跨度最多为绿色的 55%。通过噪声门限后，最多保留 7 行蓝相对绿色的残差，局部变化大时减弱处理，跳过已截断蓝值和绿色强边缘。单张、整卷和重新打开项目共用该路径。详见 [RAW 解码说明](raw-decoding.md#scanner-dngs)。

样本来自 [Liu 等，BlueNeg，ICCV 2025](https://openaccess.thecvf.com/content/ICCV2025/papers/Liu_BlueNeg_A_35mm_Negative_Film_Dataset_for_Restoring_Channel-Heterogeneous_Deterioration_ICCV_2025_paper.pdf) 的[公开数据集](https://huggingface.co/datasets/ttgroup/blueneg-release)。**Copyrighted by Tien-Tsin Wong**。保留[许可和出处](https://huggingface.co/datasets/ttgroup/blueneg-release/blob/main/LICENSE)。未提交原片或派生图。

- 用 9 个文件中的缩小版 16 位预览和原扫描设置构造了 9 个测试 DNG。它们原先都被判为正片，修正后全部识别为彩负，8 个通过蓝通道处理门限。这里没有用缩略图替代全分辨率测试。
- 用 3 个完整文件验证，其中第一张也在上述开发样本中，另外两张来自两个未参与调参的卷。运行 `node scripts/bench-scanner-blue.mjs /path/to/scan1.dng /path/to/scan2.dng`。每个文件分别以旧模式和自动模式打开。在旧模式上单独运行一次处理，核对完整 RGBA16 分块 SHA-256。三张都与自动模式一致，完整红、绿、Alpha 通道与处理前一致。另用离线 CLI 实际导出 3 张 JPEG，均识别为彩负，都提示复核取景边缘。

| 样本 | 解码尺寸 | 平坦区蓝通道局部变化 | 纹理区蓝通道局部变化 | 单独处理耗时 |
|---|---:|---:|---:|---:|
| 19941217A-08，开发 | 10056 × 6792 | 0.511 → 0.318 | 0.994 → 1.010 | 685 ms |
| 19941219C-27，独立 | 10056 × 6792 | 0.502 → 0.261 | 0.891 → 0.879 | 660 ms |
| 19941220D-18，独立 | 10224 × 6792 | 0.465 → 0.253 | 0.998 → 1.033 | 663 ms |

横、纵各取中央 75%，每隔 16 像素采样。按 8 位等效码值计算中心像素与上下左右均值的绝对差。绿色差值小于 1.2 的归到平坦区，大于 3 的归到纹理区。表中给出蓝色差值的第 65 百分位。这个指标混有颗粒、纹理与噪声。两张独立样本的平坦区变化下降 46% 至 48%，纹理区数值变化小于 4%。不能由此推断真实信噪比或色彩还原精度，也无法恢复已经丢失的染料信息。

## 16 位、ICC 和 TIFF

[LibTIFF 解码器](../wasm/tiff-decode/)取代生产路径上的 UTIF，按条带或瓦片读取，处理独立平面、灰度、Alpha 及方向。UTIF 仅用于开发对照。`node scripts/check-tiff-decode.mjs` 对照原生写出的 32 组文件，核对 16 位样本、8 位副本和嵌入配置。

[ICC 转换](../wasm/icc-transform/README.md)使用 moxcms 0.9.3，在本地按 16,384 像素分块，对带有受支持 RGB 或灰度 ICC 的 16 位 PNG 与 TIFF 执行相对色度转换。导出 PNG16 或 TIFF16 可选 sRGB、Display P3 或 Adobe RGB 兼容配置。色值转换后嵌入[对应的 ICC](../negative2positive/public/color/README.md)。普通 8 位 PNG 与 JPEG 仍交给浏览器解码。

**编辑空间仍是 sRGB。** 导入时超出 sRGB 的颜色可能被裁切。选择广色域导出会重新编码当前颜色，无法还原已丢失的色彩。JPEG 和 DNG 沿用各自的输出规则。

`npm run test:color` 导入带 Display P3 配置的 16 位分平面瓦片 TIFF，经编辑器导出三种配置，再检查元数据和像素。测试样图从导出配置回到 sRGB 后，相对同次 sRGB 输出的通道平均绝对差小于 0.77，最大差 19，量程 65,535。这里测的是输出来回转换误差，不包含片基估计或拍摄设备的色准。

## 加速与模型

- [显示缩放](../negative2positive/src/app/displayScale.js)监听分辨率媒体查询和 [Screen.change](https://developer.mozilla.org/en-US/docs/Web/API/Screen/change_event)。在窗口大小不变的情况下切换像素密度时，浏览器可能只发送其中一个事件。聚焦和操作开始时也会核对缩放比例，无须轮询。Chrome 模拟切换后连续做三轮拖动，36 次输入均触发 GPU 绘制，尚未在两台实体显示器之间验证。
- [WebGPU](../negative2positive/src/pipeline/axisAccelerator.js)只接管通过设备验证的中性轴直方图与统计。首张由 CPU 处理，后台使用生成的数据核对整数计数。预热后中位耗时至少降低 10% 才启用。小图、资源不足、设备丢失或计算繁忙时继续用 CPU。原来的 WASM 解码和推理路径保留。
- `npm run bench:gpu` 比较 8 种输入、5 种线程路径及整卷统计。Apple Metal 上约 808 万像素的中性样本，含拷入及读回，Chrome 从 76.9 ms 到 13.8 ms，WebKit 从 80 ms 到 15 ms。该数值只适用于分析步骤。Firefox 在测试机上没有可用适配器，使用 `--expect-cpu` 验证回退。直方图、曲线和 16 位转换输出都与 CPU 对照一致。
- [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/deploy.html) 1.19.2 → 1.31.1。按需载入推理模块和模型，先检查可用适配器，GPU 建立会话失败时切回 WASM。结束后释放张量和会话。在 Cloudflare 本地预览中验证了 Chrome 的 WebGPU 和 WebKit、Firefox 的 WASM。对照旧版单线程 WASM 时，MI-GAN 的 786,432 个输出值和 EfficientViT 的 614,400 个分类分数全部相同。这只适用于确定性测试样本与指定运行环境。
- 在又一次演练中，WebKit 27.2 已完成 RAW 导入，随后在 AI 修复启动时出现相同的 WASM 编译线程异常。[版本判断](../negative2positive/src/runtime/browserEngine.js)也用于推理线程数。调整后 WebKit 连续五轮完成 Cloudflare 构建的统计、RAW、语义分析、修复和释放检查。修复模型在 WebKit 使用 1 个线程，在 Chrome 和 Firefox 各使用 4 个线程。

```sh
npm install --prefix build/ort-trial --ignore-scripts onnxruntime-web@1.19.2
node scripts/compare-ort.mjs
```

首页提前请求首屏照片，延后生成像素字体索引和加载二维码。相同机器的本地生产构建中，Chrome 预热后交替五轮，首屏脚本和图片合计减少 143,927 字节，最大内容绘制中位数从 86.15 ms 降至 65.19 ms。公网表现还取决于网络、缓存与访问设备。

## 构建产物和依赖复核

| 环节 | 本轮选择 | 核对方式 |
|---|---|---|
| 彩负与扫描件 | TIFF 解码换用 LibTIFF，ICC 变换引入 moxcms 0.9.3 | 原生 TIFF 样本、16 位往返和浏览器导出 |
| RAW 与镜头 | 继续使用仓库内的 LibRaw `1.6.0-deterministic.45b40c0`、Lensfun `0.1.4` | 解码一致性、预览交接、镜头配方迁移和几何校正 |
| 推理 | ONNX Runtime Web 1.19.2 → 1.31.1 | 旧版输出、模型分片重组、推理与会话释放 |
| 网站和桌面构建 | Cloudflare Vite 插件 2.1.1 → 2.2.0，Tauri CLI 2.12.3 → 2.13.1 | 空目录安装、两种网页产物、Worker 预检和桌面打包资源 |
| 字体与配方分享 | 更新三个 Fontsource 包、fontverter 和 subset-font，qrcode-generator 1.4.4 → 2.0.4 | 多语言字形与二维码按需加载 |
| 自动化 | playwright-core 1.66.0 → 1.66.1，MCP SDK 1.32.2 → 1.32.3 | 三种浏览器、离线 16 位输入、批量中断恢复 |

依赖版本对比使用 `2b0932eb` 和 `34fb3af8`。PNG 的 pako 3.0.3 备用路径和 libheif-js 1.23.7 保留。原有的 UTIF 与 UPNG 用于测试对照。

- [版本标识](../scripts/studio-build-id.mjs)取自 Vite 产物的相对路径和内容，写入首页。启动时间只用于开发服务器。仅修改编解码器会更新诊断标识，未变的主脚本可以继续复用。标识涵盖平台适配前的网页，Cloudflare 统计脚本和 Worker 自身的版本要另外核对。隔离目录使用 Node 24 重新安装和构建，与工作树逐项比对，普通网站 163 个文件和 Cloudflare Worker 目录 168 个文件在各自版本内均相同。
- 性能测试将源码映射写到临时目录，曾把本机路径带入映射。现通过 [Rolldown 的路径转换](https://rolldown.rs/reference/Interface.OutputOptions#sourcemappathtransform)保留项目内路径。75 个映射文件通过路径检查，抽查主程序里的版本标识能回溯到正确源码行。普通发布构建未启用源码映射。
- 保留浏览器端解码。更新 PNG16 导出的 [zlib-rs](https://github.com/trifectatechfoundation/zlib-rs/releases/tag/v0.6.10) 至 0.6.10，并同步 png-rs 的依赖锁和许可。普通与 SIMD 模块输出相同。两条路径均有 pako 后备。网页和桌面不需要在线安装解码库。
- PNG、ICC、TIFF、Lensfun 和 OpenCV 的重建脚本或说明增加路径映射。OpenCV SIMD 保留原来的 5.0.0 提交和构建选项。清理生成的构建报告中的机器名和用户目录。对照旧成品，新加入的 [Vite 构建检查](../scripts/portable-assets.mjs)在旧站点发现 6 个带本机信息的文件，新站点未发现同类路径。校验覆盖 JavaScript、源映射、WASM 和文本文件。
- 根目录、Cloudflare 和离线 MCP 包分别执行 `npm outdated --prefer-online` 和 `npm audit`。2026-12-18 的最后一次检查中，三个目录均未列出过期的直接依赖或已知漏洞。本地打包的 LibRaw 和 Lensfun 需要单独维护。对桌面应用、PNG 解码、PNG 压缩和 ICC 的四份锁文件执行 [RustSec](https://rustsec.org/) 的 `cargo audit`，没有命中已知漏洞。这只覆盖工具识别的依赖与已有公告。
- 桌面锁文件列出三个停止维护的独立包，见 [RUSTSEC-2026-0370](https://rustsec.org/advisories/RUSTSEC-2026-0370.html)、[0371](https://rustsec.org/advisories/RUSTSEC-2026-0371.html)、[0372](https://rustsec.org/advisories/RUSTSEC-2026-0372.html)。它们由 `tauri-plugin-opener` 的 BSD 与 Linux 分支间接引用。此项目仅在移动端引入该插件。逐项检查 macOS、iOS 设备与模拟器、Android、Linux ARM64 与 x86-64、Windows x86-64 的 `cargo tree --locked --target …`，七份目标依赖树均没有这些包。保留告警，不添加忽略规则。依赖树检查不能替代实机测试。

## Cloudflare、流量来源与反馈

域名保持 `https://negative-converter.tokugai.com`。Cloudflare 托管静态站点、模型与反馈 API，照片解码、转换和推理在设备上执行。反馈表单只会在用户主动提交时发送填写的内容和选择的附件。

- [构建说明](../cloudflare/README.md)包括本地 Worker、构建前处理与回退方式。受 [Workers 单文件大小上限](https://developers.cloudflare.com/workers/platform/limits/)约束，MI-GAN 和 ORT WebGPU 的 WASM 拆成小文件，按带指纹的原路径流式返回。测试逐字节核对模型和运行库，确认隔离头、缓存、API 预检和本地推理。
- 本地版移除了向旧托管端转发反馈的过渡代码。`/api/feedback` 和 `/api/feedback/` 都由 Worker 处理。没有配置凭据时，接口会在读取附件前返回 503。用 `cf workers secrets list` 只读确认了生产 Worker 的 `FEEDBACK_GITHUB_TOKEN` 绑定名称。凭据的实际权限和有效期无法从名称判断。测试在本地模拟 GitHub 写入，没有发送反馈或创建真实议题。
- [Web Analytics 代码](../cloudflare/analytics.html)随 Cloudflare 构建加入全部 16 个 HTML 页面。仅在正式域名启动，检测到区域自动插入时避免重复加载。开发服务器、预览、桌面和本地盲测不主动上报。正式构建不加载 Vercel Analytics。
- 使用真实的公开统计脚本副本在三个浏览器内回放，拦截所有统计上报。每种浏览器核对 19 次页面载入，包括直接访问、外部引荐和模拟自动注入。另外分别用全新浏览器上下文打开完整 Studio，导入 16 位 PNG 和合成 CFA DNG，每次从页面打开到离开各记录一次浏览。核对浏览器实际加载的 LibRaw 模块，确认 WebKit 27.2 使用单线程版本。可读的统计载荷中未见文件名或图片内容。浏览器可能隐去引荐来源，WebKit 也未向测试提供所有离页上报的请求体。
- 这些测试没有生成线上访问记录。2026-12-18 用 `cf rum site-info list` 只读核对了站点域名、公开令牌和完整脚本，三项与代码一致，`auto_install` 为关闭状态。保留手动埋点时无需再开启自动注入。
- 发布后，在 Cloudflare Web Analytics 选择该站点和时间段，用 [Referer](https://developers.cloudflare.com/web-analytics/data-metrics/dimensions/) 查看外部来源域名。可从另一站点经普通链接进入，再对照无引荐的直接访问。来源为空也可能是浏览器或来源站点隐去了信息，无法据此断定访问者手动输入了地址。不要在链接中放置文件名或私密信息。实际仪表盘数据仍待上线后核对。

## 本地复测

2026-12-18 在 `34fb3af8` 验证了 Studio。随后两次提交只调整了 Cloudflare 反馈接口与对应测试。在 `aa4fad76` 上，`TEST_JOBS=3 npm test` 的 448 个测试文件全部通过。包含统计脚本的 Worker 在本地完成 `cf deploy --prebuilt --dry-run`。没有把构建产物上传到 Cloudflare。

在一次并发回归中，调整窗口大小后首次按下对比键的处理耗时为 17.16 ms，超过 [16 ms 的限制](../scripts/compare-preview-smoke.mjs)。画面在 21.52 ms 内显示，退出正常。维持原有门槛，单独复测三次得到 7.73、4.52、0.97 ms，重跑第三组时为 1.29 ms。首次超时的原因尚未确定。

六组浏览器回归共 58 项，重跑第三组后全部通过。以下命令在仓库根目录执行。六组可以顺序运行。`scripts/smoke-test.mjs` 会自行启动 Vite。如果需要同时保留开发服务器，另用一个干净的 Git 工作树运行这些测试。

```sh
npm ci
TEST_JOBS=4 npm test
npm run build:web
node scripts/check-dist-asset-names.mjs
npm run test:seo
npm run test:promotion
npm run test:color
npm run test:blind
npm run bench:gpu
npm run test:hsl-sweep
node scripts/agent-smoke.mjs
npm ci --prefix scripts/agent-mcp
node scripts/agent-mcp/smoke.mjs
node scripts/agent-strip-smoke.mjs
node scripts/agent-resume-smoke.mjs
for i in 1 2 3 4 5 6
do
  SMOKE_SHARD="$i/6" node scripts/smoke-test.mjs || exit 1
done
npm run test:rust -- --locked
npm run test:rust -- --locked --no-default-features
```

- 可用 `NC_TEST_BROWSER=webkit` 或 `NC_TEST_BROWSER=firefox` 重跑配色、两阶段、盲测、GPU、实拍导出和 Cloudflare 测试，需要本地对应的 Playwright 浏览器。Firefox 支持 `NC_TEST_FIREFOX_BIN` 指定独立可执行文件。测试使用 Chrome 159、WebKit 27.2、Firefox 162.0.1。macOS 27 的 Firefox 测试使用隔离的测试应用目录，背景见 [Playwright 问题记录](https://github.com/microsoft/playwright/issues/42768)。
- 桌面依赖升级到 Tauri 2.13.1 与 [带内存压力设置的 Wry 0.58.2](../src-tauri/vendor/wry/NEGATIVE-CONVERTER.md)。macOS 两种特性组合各 115 个 Rust 测试通过。Debian 13 ARM64 虚拟机通过 116 个 Rust 测试，使用 Xvfb 启动并核实 WebKitGTK 内存限制。iOS 模拟器目标仅做 `cargo check --target aarch64-apple-ios-sim --manifest-path src-tauri/Cargo.toml --no-default-features --locked`，仍有编译警告。未验证实体 iPhone、iPad 或 Windows。
- [桌面 CI](../.github/workflows/desktop-ci.yml)增加了本地 Cloudflare、两阶段、色彩和盲测回归。以上为本机证据，未触发远程 CI、推送分支、部署站点或修改 DNS。

## 指南广告与桌面统计

此前的验证记录对应影像架构基线 `69b1410f`。本节补充本地分支截至 `01c42832` 的广告和统计改动。没有发布网站或桌面程序，也没有切换域名。

- [网页广告](guide-ads.md)使用 `6608793497` 这个 320 × 50 的手动展示广告位。正式域名的 10 篇公开指南在读者接近页脚时至多请求一次。后续更新为网页版编辑器增加了顶栏广告，照片就绪且空间充足后显示。隐私页提供统一的本机关闭选项。16 个网页全部使用普通 HTML，同一广告位的 AMP 片段保留在文档中。下载页和桌面端不加载广告。
- [桌面使用统计](desktop-usage.md)默认关闭。用户开启后，原生进程每次运行只计一次启动、首次成功显影和首次成功保存。数据集 `nc_desktop_usage` 与网站访问来源分开，统计不含照片、路径或安装标识，不可用于计算独立用户。
- [Cloudflare 本地验证](../cloudflare/README.md)在独立目录重装依赖后，169 个静态文件、Worker 脚本和配置文件的 SHA-256 均与原构建相同。最大静态文件为 19,314,258 字节。部署预检识别到静态资源、桌面数据集与限流绑定。线上广告填充、实际统计事件和账号面板尚未验证。

### 追加验证

| 范围 | 本地结果 |
| --- | --- |
| 指南与访问来源 | Chrome、WebKit 和 Firefox 测试了 10 篇指南的正文、页脚和广告间距。广告无填充、被拦截或请求一直等待时仍能阅读。请求等待期间可以打开隐私页并关闭后续广告。使用本地广告替身和公开统计脚本副本，外部请求全部拦截。 |
| 来源与浏览器隐私 | 从外部测试页打开指南并来回滚动，只记录一次页面访问。Chrome、WebKit 提供来源域名，Firefox 在此次测试中隐去来源。对照 16 个页面、显式来源和直接访问，统计与浏览器提供的值一致。 |
| 编辑器 | Node 24 和 Node 26 分别通过 450 个测试文件。六组 Chrome 回归共 58 项通过。在 `ebd3074b` 验证前三组，第四至第六组首次超时后在 `5796378e` 重跑。以上版本的编辑器运行代码一致。 |
| 性能及导出 | 高负载并发测试中，Node 26 的设置键、缩略图计时超标，Chrome 的一次除尘曝光拖动只绘出 7 帧。分开复测保留原阈值，232 个滑块设置键与 1200 像素缩略图采样的耗时中位数分别为 1.26 和 1.64 毫秒。拖动绘出 30 帧且未触发全分辨率转换或除尘。松手后立即、0.5 秒和 3 秒导出的像素均与处理完成后相同。 |
| 原生验证 | macOS 默认、禁用默认特性、Mac App Store 三种配置分别通过 121 项 Rust 测试。Debian 13 ARM64 虚拟机通过 122 项。两个系统运行了原生预览程序，开关均通过初始关闭、取消、开启、窗口重载和关闭检查。 |
| 统计请求 | macOS 两个发行渠道的 6 个原生请求在本地 HTTPS 环境连接测试 Worker，均为 77 至 80 字节，返回 204。三种浏览器的模拟桌面桥还覆盖撤销、批量保存、重复保存和统计发送失败。 |
| 平台限制 | 成功交叉编译 Windows x86-64 应用和测试可执行文件。没有在 Windows 运行原生应用。指南广告未产生真实展示，桌面统计未发送线上事件。 |
