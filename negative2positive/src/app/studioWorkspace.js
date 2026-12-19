import { exportSummary } from './exportControls.js';
import { panelRelevance, inferSourceKind } from './panelRelevance.js';
import { DEFAULT_FILE_LIST_SORT, normalizeFileListSort } from './fileListOrder.js';
import '../styles/studio.css';
import '../styles/pixel-fonts.css';
import '../styles/studio-pixel.css';
import '../styles/photo-switch-feedback.css';
import '../styles/studio-mobile.css';
import '../styles/darkroom.css';

export const studioText = {
  zh: {
    preview: '本地胶片暗房', add: '添加照片', menu: '帮助与设置',
    scan: '翻拍', scanHint: '用 USB 接上的相机翻拍底片：实时看到转正后的画面，拍下自动转换。', scanMenu: '相机翻拍（Leica M11；其他 Leica、Sony、Fujifilm 为 Beta）',
    loupe: '手机翻拍', loupeHint: '把手机对准底片（有微距镜头时自动使用），实时看到转正后的画面；拍下即加入照片列表。',
    title: '免费胶片负片转换', subtitle: '在本机转换负片、校正正片，无需上传照片。',
    importBatch: '可多选照片，也可把一组照片拖到这里',
    importHint: '自动取景与转换 · 保留原文件 · 照片不上传', formats: '支持尼康、佳能、索尼、富士、松下等相机 RAW，以及 HEIC、TIFF、PNG 和 JPEG',
    edit: '调色', editHint: '从自然的正片开始，找到你的色彩。', look: '色彩风格',
    natural: '自然', warm: '暖调', frontier: '鲜明', noritsu: '柔和',
    basic: '基本调整', brightness: '亮度', contrast: '对比', temperature: '冷暖', tint: '色偏', saturation: '饱和',
    cool: '冷', warmEnd: '暖', green: '绿', magenta: '洋红',
    balance: '校正偏色', reset: '重置调色', more: '更多调整', repair: '修复',
    conversion: '转换', conversionHint: '胶片类型、片基与引擎。默认自动处理，需要时可以手动校正。',
    processing: '正在处理照片…', ready: '正片已就绪', failed: '转换未完成，请在“转换”中重试',
    openingPhoto: '正在打开 {name}…', preparingPhoto: '正在转换 {name}…', provisionalPreview: '预览',
    photoSwitchHint: '正在本机加载与处理，你可以继续选择其他照片。', photoSwitchTile: '打开中…',
    empty: '添加照片后开始调色', photos: '照片', sync: '同步调色', selected: '已选 {count} 张',
    syncHint: '只同步色彩，不改变其他照片的裁切、片基和修复。', synced: '已同步到 {count} 张照片',
    colorCorrect: '一键色彩校正', colorCorrectHint: '自动校正偏色、雾化与明暗，之后可用 CMYD 微调。',
    colorCorrectApplied: '已应用色彩校正 · 再按一次可关闭',
    colorCorrectRoll: '整卷色彩校正', colorCorrectRollOn: '整卷都校正', colorCorrectRollOff: '整卷都不校正',
    colorCorrectRollHint: '用于这一卷的每张照片，之后加入的照片也照此处理。',
    colorCorrectRollDone: '已为整卷 {count} 张照片开启色彩校正', colorCorrectRollCleared: '已为整卷 {count} 张照片关闭色彩校正',
    syncCrop: '同步裁剪', syncCropHint: '把当前照片的裁剪框、旋转和镜像复制到其他所选照片，色彩不变。', cropSynced: '裁剪已同步到 {count} 张照片',
    export: '导出', sampleHint: '在照片上点击应为中性灰的区域；按 Esc 取消。',
    retry: '重新转换', advancedHint: '只在需要时展开。这里保留原来的精细控制。',
    floatLab: '浮点冲洗 · 16 位原片',
    exportSettings: '文件格式与质量', exportSelected: '导出所选 {count} 张', exportCurrent: '导出当前照片', exportCurrentDng: '导出当前照片（线性 DNG）', undo: '撤销', redo: '重做',
    exportIndividualSelected: '逐张下载所选 {count} 张', selectionHint: '勾选照片；按住 Shift 可连续选择。',
    composition: '构图', border: '边框', curves: '曲线', fine: 'RGB / CMY 精调', looks: '全部风格与预设',
    lens: '镜头校正', autoFrame: '自动取景设置', compositionHint: '导入时自动识别成像区域。支持 135、半格、宽幅及 120 多种画幅；识别不可靠时保留完整画面，供你确认。',
    borderHint: '添加模拟胶片齿孔与边码；不是恢复原片上被裁掉的信息。预览与导出可分别设置。',
    borderPreview: '预览胶片边框', borderPreviewOff: '胶片边框预览中 · 关闭', borderExport: '导出时包含边框与边码', borderExportAction: '导出带边框照片',
    batch: '批量工具', batchHint: '同步调色只复制色彩。处理设置还包括片基、白平衡校正和镜头等；两者都保留各照片的构图。',
    allSettings: '同步片基与处理设置…', saveSettings: '保存当前照片设置', clearQueue: '清空照片列表…', newSession: '关闭照片，重新开始…',
    mergeHint: '把同一格底片的 2–5 次拍摄合成一个 16 位文件：平均叠加降噪，HDR 合并不同曝光。', mergeAverage: '合成已选：平均叠加', mergeHdr: '合成已选：HDR 包围曝光',
    splitTrim: '四周裁入 (%)', splitDevelop: '负片转正片',
    splitHint: '一张扫描上有多张照片（例如一格底片上拍了 2×4 张小画面）时，把每张切成独立的照片；负片会同时冲成正片，每张有自己的影调。', splitScans: '拆分已选：一张扫描多张照片',
    clearConfirm: '清空照片列表后，将无法再切换到这些照片。请先导出需要保留的结果。继续吗？',
    newConfirm: '关闭当前照片和列表？未导出的结果将丢失，原始文件不会被删除。',
    hidePanel: '收起调整', showPanel: '展开调整', hideStrip: '收起照片条', showStrip: '展开照片条', tabs: '照片工具',
    recipe: '配方', recipeHint: '把这张照片的转换设置压缩成一段短代码或二维码分享；粘贴朋友的代码或上传二维码图片，查看后即可套用。不含裁切与文件信息。',
    projectHint: '工程文件记录整卷：照片列表、每张的设置、片基参考和元数据。之后把它和原片一起拖进来即可恢复。', saveProject: '保存工程文件…', openProject: '打开工程文件…', restoreProject: '恢复上次的胶卷', restoreNotice: '上次胶卷的编辑还在。',
    metadata: '胶卷与画格', metadataHint: '胶片、ISO、相机、镜头、冲洗、冲印店、日期和画格号会写进导出文件的 EXIF 与 XMP。',
    lightTable: '光桌', stripView: '照片条', lightTableHint: '以网格查看整卷，颜色是否统一一眼可见。',
    photoSort: '排序', sortModifiedDesc: '修改日期：新到旧', sortModifiedAsc: '修改日期：旧到新', sortNameAsc: '名称：A–Z', sortNameDesc: '名称：Z–A',
    cyan: '青 / 红', testStrip: '试条', dodgeBurn: '加减光', flatField: '平场校正', labMatch: '匹配店扫',
    baseSampleHint: '点击未曝光的胶片边缘采样；按 Esc 取消。', resetAll: '重置全部调整',
    scope: '当前照片', fullResetConfirm: '重置当前照片的色彩、白平衡和引擎调整？此操作可以撤销。',
    restart: '从原片重新处理…', restartConfirm: '清除当前照片的构图、调色和历史记录，从原片重新转换？请先导出需要保留的结果。',
    settingsConfirm: '将当前照片的处理设置（包括片基、白平衡校正、镜头等）应用到其他所选照片？各照片的构图会保留。',
    borderScope: '边框与边码设置用于本次导出的所有所选照片。', quickColor: '快速定位调色工具',
    scanChannels: '彩负扫描件保留独立通道（16 位 ICC TIFF / PNG）',
    autoCrop: '自动裁切成像区域（关闭则保留边字与齿孔）', restoreFrame: '恢复完整画面', frameApplied: '已自动裁切 · 查看构图', frameFilm: '已裁到胶片（保留齿孔与边字）· 查看构图', frameReview: '未自动裁切 · 请确认构图',
    detectingFrame: '正在识别成像区域与倾斜角度…', frameAnalysis: '颜色仅分析成像区域', preparingOriginal: '正在准备原图…',
    frameIncomplete: '画格边界不完整 · 已保留全图，请手动确认构图',
    confirmAnalysis: '确认成像区域', analysisHint: '框住作为基准的区域，避开片边和齿孔。去色罩和颜色分析只按这个区域计算，不裁切输出，也不重新取样片基。', analysisReview: '成像区域待确认 · 保留原有颜色基准',
    expired: '过期卷', expiredHint: '专门处理放久了的胶卷：先看诊断，再用五个滑块决定去雾、中和偏色、交叉偏色、亮度和对比的强度。负片会先按常规转正，再进入这里。',
    expiredModeOn: '进入过期卷抢救', expiredModeOff: '退出过期卷抢救'
  },
  en: {
    preview: 'Your local darkroom', add: 'Add photos', menu: 'Help & settings',
    scan: 'Camera scan', scanHint: 'Scan film with a camera on USB: its live view converted live, each shot imported and converted.', scanMenu: 'Camera scan (Leica M11; other Leica, Sony and Fujifilm in beta)',
    loupe: 'Phone scan', loupeHint: 'Point your phone at the negative (its macro lens is used when it has one) and see it converted live; capture adds the frame to the photos.',
    title: 'Free film negative converter', subtitle: 'Convert negatives and correct slides on your device. No photo uploads.',
    importBatch: 'Select multiple photos, or drop a batch here',
    importHint: 'Auto frame & convert · Originals preserved · No uploads', formats: 'Camera RAW from Nikon, Canon, Sony, Fujifilm, Panasonic and more, plus HEIC, TIFF, PNG and JPEG',
    edit: 'Color', editHint: 'A natural starting point. A look that is yours.', look: 'Color style',
    natural: 'Natural', warm: 'Warm', frontier: 'Vivid', noritsu: 'Soft',
    basic: 'Adjustments', brightness: 'Brightness', contrast: 'Contrast', temperature: 'Warmth', tint: 'Tint', saturation: 'Saturation',
    cool: 'Cool', warmEnd: 'Warm', green: 'Green', magenta: 'Magenta',
    balance: 'Correct color cast', reset: 'Reset color', more: 'More adjustments', repair: 'Retouch',
    conversion: 'Convert', conversionHint: 'Film type, film base and engine. Start automatically, refine when needed.',
    processing: 'Processing photo…', ready: 'Positive ready', failed: 'Conversion incomplete. Open Convert to retry.',
    openingPhoto: 'Opening {name}…', preparingPhoto: 'Converting {name}…', provisionalPreview: 'preview',
    photoSwitchHint: 'Loading and processing on your device. You can choose another photo.', photoSwitchTile: 'Opening…',
    empty: 'Add a photo to start editing', photos: 'Photos', sync: 'Sync color', selected: '{count} selected',
    syncHint: 'Only color is synced. Each photo keeps its crop, film base and retouching.', synced: 'Color synced to {count} photos',
    colorCorrect: 'One-click color correction', colorCorrectHint: 'Corrects color cast, fog and tone. Fine-tune with CMYD afterwards.',
    colorCorrectApplied: 'Color correction is on · press again to turn it off',
    colorCorrectRoll: 'Color correction for the whole roll', colorCorrectRollOn: 'Correct the whole roll', colorCorrectRollOff: 'Turn it off for the whole roll',
    colorCorrectRollHint: 'For every photo of this roll, and for photos added to it later.',
    colorCorrectRollDone: 'Color correction is on for all {count} photos of the roll', colorCorrectRollCleared: 'Color correction is off for all {count} photos of the roll',
    syncCrop: 'Sync crop', syncCropHint: 'Copies this photo\'s crop, rotation and mirroring to the other selected photos. Their color stays.', cropSynced: 'Crop synced to {count} photos',
    export: 'Export', sampleHint: 'Click an area that should be neutral gray. Press Esc to cancel.',
    retry: 'Convert again', advancedHint: 'Optional controls for a more precise finish.',
    floatLab: 'Float development · 16-bit scans',
    exportSettings: 'File format & quality', exportSelected: 'Export {count} selected', exportCurrent: 'Export current photo', exportCurrentDng: 'Export current photo (linear DNG)', undo: 'Undo', redo: 'Redo',
    exportIndividualSelected: 'Download {count} selected individually', selectionHint: 'Check photos to select. Shift-click selects a range.',
    composition: 'Crop', border: 'Border', curves: 'Curves', fine: 'RGB / CMY fine tuning', looks: 'All styles & presets',
    lens: 'Lens correction', autoFrame: 'Auto frame settings', compositionHint: 'Detect the image area on import: 135, half frame, panoramic and 120 formats. Uncertain detections keep the full image for review.',
    borderHint: 'Add simulated sprockets and edge markings, not recovered film data. Preview and export are separate choices.',
    borderPreview: 'Preview film border', borderPreviewOff: 'Film border preview on · Turn off', borderExport: 'Include border & markings in export', borderExportAction: 'Export with film border',
    batch: 'Batch tools', batchHint: 'Sync color copies color only. Processing settings also copy film base, WB gains and lens settings. Both preserve each photo\'s geometry.',
    allSettings: 'Sync base & processing settings…', saveSettings: 'Save current photo settings', clearQueue: 'Clear photo list…', newSession: 'Close photos & start again…',
    mergeHint: 'Merge 2–5 shots of the same frame into one 16-bit file: average stacks for less noise, HDR combines exposure brackets.', mergeAverage: 'Merge selected: average', mergeHdr: 'Merge selected: HDR brackets',
    splitTrim: 'Trim per edge (%)', splitDevelop: 'Develop negatives',
    splitHint: 'When one scan holds several pictures (a camera that exposes a grid of small pictures on each frame), cut every picture into a photo of its own. Negatives are developed into positives as they are cut, each with its own tone.', splitScans: 'Split selected: several pictures per scan',
    clearConfirm: 'Clear the photo list? Export any results you want to keep first.', newConfirm: 'Close this photo and the list? Unexported results will be lost. Original files will not be deleted.',
    hidePanel: 'Hide controls', showPanel: 'Show controls', hideStrip: 'Hide photos', showStrip: 'Show photos', tabs: 'Photo tools',
    recipe: 'Recipe', recipeHint: 'Share this photo\'s conversion as a short code or QR; paste a friend\'s code or upload their QR image to review and apply it. No crop or file data travels.',
    projectHint: 'A project file records the roll: the photo list, every frame\'s settings, the roll reference and the metadata. Drop it back in with the originals to restore everything.', saveProject: 'Save project…', openProject: 'Open project…', restoreProject: 'Restore last roll', restoreNotice: 'Your last roll\'s edits are still here.',
    metadata: 'Roll & frame', metadataHint: 'Film, ISO, camera, lens, process, lab, date and frame number go into the EXIF and XMP of every export.',
    lightTable: 'Light table', stripView: 'Film strip', lightTableHint: 'Show the whole roll as a grid so colour consistency is visible at a glance.',
    photoSort: 'Sort', sortModifiedDesc: 'Modified: newest first', sortModifiedAsc: 'Modified: oldest first', sortNameAsc: 'Name: A–Z', sortNameDesc: 'Name: Z–A',
    cyan: 'Cyan / red', testStrip: 'Test strip', dodgeBurn: 'Dodge and burn', flatField: 'Flat field', labMatch: 'Match a lab scan',
    baseSampleHint: 'Click an unexposed film edge to sample it. Press Esc to cancel.', resetAll: 'Reset all adjustments',
    scope: 'Current photo', fullResetConfirm: 'Reset color, white balance and engine adjustments for this photo? You can undo this change.',
    restart: 'Reprocess from original…', restartConfirm: 'Clear geometry, color and history for this photo and convert the original again? Export any results you want to keep first.',
    settingsConfirm: 'Copy film base, WB gains, lens and other processing settings to the other selected photos? Their geometry will be preserved.',
    borderScope: 'These border and marking settings apply to all photos in this export.', quickColor: 'Jump to color tools',
    scanChannels: 'Preserve negative channels (16-bit ICC TIFF / PNG)',
    autoCrop: 'Crop image area (off: keep original film edges)', restoreFrame: 'Restore full image', frameApplied: 'Auto-cropped · Review framing', frameFilm: 'Cropped to the film, edges kept · Review framing', frameReview: 'Not auto-cropped · Review framing',
    detectingFrame: 'Detecting the image area and tilt…', frameAnalysis: 'Color analysis uses the image area only', preparingOriginal: 'Preparing original…',
    frameIncomplete: 'Incomplete frame edges · Full image kept; review framing manually',
    confirmAnalysis: 'Confirm image area', analysisHint: 'Frame the area to use as the reference, excluding film edges and holes. Mask removal and color analysis are measured on it; output framing and film-base sampling do not change.', analysisReview: 'Confirm image area · Previous color reference retained',
    expired: 'Expired', expiredHint: 'For rolls that sat too long: read the diagnosis, then set how far fog removal, cast neutralising, crossover, brightness and contrast go. Negatives are converted first as usual, then rescued here.',
    expiredModeOn: 'Start expired-roll rescue', expiredModeOff: 'Leave expired-roll rescue'
  },
  ja: {
    preview: 'ローカルのフィルム暗室', add: '写真を追加', menu: 'ヘルプと設定',
    scan: '複写', scanHint: 'USB でつないだカメラでフィルムを複写します。ライブ映像を変換して表示し、撮影した写真を自動で取り込みます。', scanMenu: 'カメラで複写（Leica M11、ほかの Leica・Sony・Fujifilm はベータ）',
    loupe: 'スマホで複写', loupeHint: 'スマホを原板に向けると（マクロレンズがあれば自動で使います）変換後の画面がライブで見え、撮影すると写真一覧に加わります。',
    title: '無料のフィルムネガ変換', subtitle: 'ネガ変換もポジ補正も端末内で。写真のアップロードは不要です。',
    importBatch: '複数選択、または写真をまとめてドロップ',
    importHint: '自動取景・変換 · 元画像を保持 · 写真の送信なし', formats: 'ニコン・キヤノン・ソニー・富士フイルム・パナソニックなどのカメラ RAW と HEIC・TIFF・PNG・JPEG に対応',
    edit: '色調整', editHint: '自然な仕上がりから、自分らしい色へ。', look: '色のスタイル',
    natural: '自然', warm: '暖色', frontier: '鮮やか', noritsu: '柔らか',
    basic: '基本調整', brightness: '明るさ', contrast: 'コントラスト', temperature: '色温度', tint: '色かぶり', saturation: '彩度',
    cool: '寒色', warmEnd: '暖色', green: '緑', magenta: 'マゼンタ',
    balance: '色かぶりを補正', reset: '色調整をリセット', more: '詳細な調整', repair: '修復',
    conversion: '変換', conversionHint: 'フィルム種類・ベース・エンジン。自動変換を出発点に、必要なところを調整できます。',
    processing: '写真を処理しています…', ready: '変換完了', failed: '変換が完了していません。「変換」から再試行してください。',
    openingPhoto: '{name} を開いています…', preparingPhoto: '{name} を変換しています…', provisionalPreview: 'プレビュー',
    photoSwitchHint: 'この端末で読み込み・処理中です。他の写真も選択できます。', photoSwitchTile: '読み込み中…',
    empty: '写真を追加すると色調整できます', photos: '写真', sync: '色調整を同期', selected: '{count} 枚選択中',
    syncHint: '色だけを同期します。切り抜き・フィルムベース・修復は各写真の設定を保ちます。', synced: '{count} 枚に色調整を同期しました',
    colorCorrect: 'ワンクリック色補正', colorCorrectHint: '色かぶり・かぶり・明暗を自動補正。CMYD で微調整できます。',
    colorCorrectApplied: '色補正を適用中 · もう一度押すと解除します',
    colorCorrectRoll: 'ロール全体の色補正', colorCorrectRollOn: 'ロール全体を補正', colorCorrectRollOff: 'ロール全体の補正を解除',
    colorCorrectRollHint: 'このロールのすべての写真と、あとから追加する写真に適用します。',
    colorCorrectRollDone: 'ロールの {count} 枚すべてに色補正を適用しました', colorCorrectRollCleared: 'ロールの {count} 枚すべての色補正を解除しました',
    syncCrop: '切り抜きを同期', syncCropHint: 'この写真の切り抜き・回転・反転を他の選択写真にコピーします。色は変わりません。', cropSynced: '{count} 枚に切り抜きを同期しました',
    export: '書き出し', sampleHint: '写真の中の無彩色の部分をクリック。Esc で終了します。',
    retry: '再変換', advancedHint: '必要なときだけ使える、細かな仕上げのための設定。',
    floatLab: '浮動小数点現像 · 16 bit 原版',
    exportSettings: '形式と画質', exportSelected: '選択した {count} 枚を書き出す', exportCurrent: '現在の写真を書き出す', exportCurrentDng: '現在の写真を書き出す（リニア DNG）', undo: '取り消す', redo: 'やり直す',
    exportIndividualSelected: '選択した {count} 枚を個別に保存', selectionHint: 'チェックで選択。Shift を押しながらクリックで範囲を選べます。',
    composition: '構図', border: '枠', curves: 'カーブ', fine: 'RGB / CMY 微調整', looks: '全スタイルとプリセット',
    lens: 'レンズ補正', autoFrame: '自動フレーム設定', compositionHint: '読み込み時に画像領域を検出。135・ハーフ・パノラマ・120 各画幅に対応。不確かな場合は全体を保持して確認を促します。',
    borderHint: 'パーフォレーションと端文字の再現です。失われた情報の復元ではありません。表示と書き出しは別々に設定できます。',
    borderPreview: 'フィルム枠を表示', borderPreviewOff: 'フィルム枠を表示中 · 解除', borderExport: '枠と端文字を書き出しに含める', borderExportAction: '枠付きで書き出す',
    batch: '一括操作', batchHint: '色同期は色だけをコピーします。処理設定はベース・WB補正・レンズなども同期します。どちらも各写真の構図を保ちます。',
    allSettings: 'ベースと処理設定を同期…', saveSettings: '現在の写真の設定を保存', clearQueue: '写真一覧を空にする…', newSession: '写真を閉じてやり直す…',
    mergeHint: '同じコマの 2〜5 枚の撮影を 1 つの 16 bit ファイルに合成します。平均でノイズを減らし、HDR で露出ブラケットを統合します。', mergeAverage: '選択を合成：平均', mergeHdr: '選択を合成：HDR ブラケット',
    splitTrim: '各辺の切り込み (%)', splitDevelop: 'ネガをポジに変換',
    splitHint: '1 枚のスキャンに複数の写真がある場合（1 コマに小さな写真を格子状に写すカメラなど）、それぞれを独立した写真に切り分けます。ネガは同時にポジに現像され、1 枚ごとにトーンが決まります。', splitScans: '選択を分割：1 スキャンに複数の写真',
    clearConfirm: '写真一覧を空にしますか？必要な結果を先に書き出してください。', newConfirm: '現在の写真と一覧を閉じますか？未保存の結果は失われますが、元ファイルは削除しません。',
    hidePanel: '調整を隠す', showPanel: '調整を表示', hideStrip: '写真一覧を隠す', showStrip: '写真一覧を表示', tabs: '写真ツール',
    recipe: 'レシピ', recipeHint: 'この写真の変換設定を短いコードや QR で共有し、友達のコードを貼り付けるか QR 画像を読み込み、確認して適用できます。切り抜きやファイル情報は含みません。',
    projectHint: 'プロジェクトには写真一覧・各コマの設定・ロール基準・メタデータが入ります。原板と一緒に戻せば復元できます。', saveProject: 'プロジェクトを保存…', openProject: 'プロジェクトを開く…', restoreProject: '前回のロールを復元', restoreNotice: '前回のロールの編集が残っています。',
    metadata: 'ロールとコマ', metadataHint: 'フィルム・ISO・カメラ・レンズ・現像・ラボ・日付・コマ番号を書き出しファイルの EXIF と XMP に書き込みます。',
    lightTable: 'ライトテーブル', stripView: 'フィルムストリップ', lightTableHint: 'ロール全体をサムネイルの一覧で表示し、色の統一を一目で確認します。',
    photoSort: '並び順', sortModifiedDesc: '更新日時：新しい順', sortModifiedAsc: '更新日時：古い順', sortNameAsc: '名前：A–Z', sortNameDesc: '名前：Z–A',
    cyan: 'シアン / 赤', testStrip: 'テストストリップ', dodgeBurn: '覆い焼き・焼き込み', flatField: 'フラットフィールド', labMatch: 'ラボスキャンに合わせる',
    baseSampleHint: '未露光のフィルム端をクリック。Esc で終了します。', resetAll: '全調整をリセット',
    scope: '現在の写真', fullResetConfirm: '色・ホワイトバランス・エンジンの調整をリセットしますか？取り消し可能です。',
    restart: '元画像から再処理…', restartConfirm: '現在の写真の構図・色・履歴を消去して再変換しますか？必要な結果を先に書き出してください。',
    settingsConfirm: 'ベース・WB補正・レンズなどの処理設定を他の選択写真にコピーしますか？各写真の構図は保持します。',
    borderScope: '枠と端文字の設定は、今回書き出す選択写真すべてに適用します。', quickColor: '色調整ツールへの移動',
    scanChannels: 'ネガの各色を独立して読み込む（16 bit ICC TIFF / PNG）',
    autoCrop: '撮影窓を切り抜く（オフで元の端文字・穴を保持）', restoreFrame: '画像全体に戻す', frameApplied: '自動切り抜き済み · 構図確認', frameFilm: 'フィルムで切り抜き（穴と端文字を保持）· 構図確認', frameReview: '未切り抜き · 構図を確認',
    detectingFrame: '撮影窓と傾きを検出しています…', frameAnalysis: '撮影窓のみで色を解析', preparingOriginal: '元画像を準備しています…',
    frameIncomplete: '画枠の端が不足 · 全体を保持しました。構図を確認してください',
    confirmAnalysis: '撮影窓を確認', analysisHint: '基準にする範囲を、端や穴を除いて囲んでください。マスク除去と色の解析はこの範囲で行い、出力の構図やベース採取は変更しません。', analysisReview: '撮影窓の確認が必要 · 前の色基準を維持',
    expired: '期限切れ', expiredHint: '古くなったフィルム専用。診断を確認し、かぶり除去・色かぶり中和・クロスオーバー・明るさ・コントラストの強さを決めます。ネガは通常どおり先に変換してからここへ進みます。',
    expiredModeOn: '期限切れフィルムの救済を開始', expiredModeOff: '期限切れフィルムの救済を終了'
  }
};

/**
 * Presentation surfaces inside the viewer-local switch veil.
 *
 * A cold target's own pixels (the retained 1200 px `photoPreviews` copy, its
 * filmstrip thumbnail or a provisional embedded-preview frame) are drawn here,
 * on the veil's opaque background, never on #canvas: they cannot inherit the
 * outgoing zoom/pan or touch display state, and nothing needs restoring on an
 * error. Everything shown is presentation-only and bound to one target; it is
 * released whenever the veil hides or the target changes.
 */
export function createPhotoSwitchPresentation(feedback, { label = () => '' } = {}) {
  const surface = kind => feedback.querySelector(`[data-surface="${kind}"]`);
  const suffix = () => feedback.querySelector('.studio-photo-switch-provisional');
  let target = null;
  let bitmapContext = null;
  const reveal = (item, kind, shown) => {
    target = item;
    for (const name of ['image', 'thumbnail', 'bitmap']) {
      const node = surface(name);
      if (node) node.hidden = name !== shown;
    }
    feedback.dataset.provisional = kind;
    const chip = suffix();
    if (chip) chip.textContent = label();
  };
  const presentation = {
    get target() { return target; },
    get kind() { return feedback.dataset.provisional || null; },
    // The retained converted copy (ImageData), drawn synchronously.
    showImageData(item, image, kind = 'cached') {
      const canvas = surface('image');
      if (!canvas || !image?.width || !image?.height) return false;
      canvas.width = image.width;
      canvas.height = image.height;
      canvas.getContext('2d').putImageData(image, 0, 0);
      reveal(item, kind, 'image');
      return true;
    },
    // A filmstrip thumbnail (data URL of any kind), upscaled by the browser.
    showUrl(item, url, kind = 'thumbnail') {
      const image = surface('thumbnail');
      if (!image || !url) return false;
      if (image.getAttribute('src') !== url) image.src = url;
      reveal(item, kind, 'thumbnail');
      return true;
    },
    // A provisional ImageBitmap: transferFromImageBitmap does no per-pixel
    // main-thread work and takes ownership of the bitmap.
    showBitmap(item, bitmap, kind = 'embedded') {
      const canvas = surface('bitmap');
      bitmapContext ||= canvas?.getContext('bitmaprenderer');
      if (!bitmapContext || !bitmap) { bitmap?.close?.(); return false; }
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      bitmapContext.transferFromImageBitmap(bitmap);
      reveal(item, kind, 'bitmap');
      return true;
    },
    // The Studio flush calls these two with its diffed writer (`set`), so an
    // unchanged label or a released veil writes nothing and every write is
    // counted (R1-116).
    relabel(set = writeDirectly) {
      set(suffix(), 'textContent', target ? label() : '');
    },
    clear(set = writeDirectly) {
      if (!target && !feedback.dataset.provisional) return;
      target = null;
      set(feedback, 'dataset.provisional', undefined);
      const canvas = surface('image');
      if (canvas) { set(canvas, 'hidden', true); set(canvas, 'width', 0); set(canvas, 'height', 0); }
      const image = surface('thumbnail');
      if (image) { set(image, 'hidden', true); set(image, '@src', null); }
      const bitmap = surface('bitmap');
      if (bitmap) {
        set(bitmap, 'hidden', true);
        try { bitmapContext?.transferFromImageBitmap(null); } catch { /* engines without the null release */ }
      }
      set(suffix(), 'textContent', '');
    },
  };
  return presentation;
}

// Elements the Studio flush writes (or reads), looked up once at mount.
const STUDIO_SYNC_IDS = [
  'studioBatchActions', 'uploadPlaceholder', 'studioSampleHint', 'studioTab-expired', 'studioExpiredMode',
  'studioImportAutoCrop', 'studioAutoCrop', 'studioRestoreFrame',
  'studioConfirmAnalysis', 'maskAreaBtn', 'studioAnalysisStatus', 'studioFrameNotice', 'studioColorControls', 'studioHistory',
  'studioExport', 'studioStatus', 'studioFilename', 'studioSelection', 'studioSync', 'studioSyncCrop', 'dustQuickBtn', 'exportZipBtn', 'exportSingleBtn',
  'exportAllBtn', 'studioUndo', 'studioRedo', 'undoBtn', 'redoBtn', 'studioRetry', 'studioApplyLens', 'studioResetAll',
  'studioRestart', 'exportSprocketBtn', 'studioExportBorder', 'studioClearQueue', 'studioSaveProject',
  'studioOpenProject', 'studioRestoreProject', 'studioWelcomeRestore', 'studioWelcomeRestoreBtn', 'studioMergeAverage', 'studioMergeHdr', 'studioSplitScans', 'studioNewSession', 'studioAdd',
  'studioLoupe', 'studioScan', 'saveSettingsBtn', 'applyToSelectedBtn', 'exportBtn', 'filmSettingsSection',
  'studioPhotoSwitchFeedback', 'studioPhotoSwitchMessage', 'studioPhotoSwitchHint', 'canvasContainer',
  'previewToolbar', 'canvasTransformWrapper', 'studioBorderPreviewOff', 'sprocketPreviewBtn',
  'studioColorCorrect', 'studioColorCorrectStatus', 'studioColorCorrectRoll',
];
// Shown once a photo is converted, hidden before.
const STUDIO_STEP3_SECTIONS = ['toneSection', 'colorSection', 'cmySection', 'additionalSection', 'consoleSection',
  'aiBrushSection', 'dustRemovalSection', 'advancedSection', 'enlargerSection', 'testStripSection', 'paperSection',
  'dodgeBurnSection', 'flatFieldSection', 'labMatchSection', 'metadataSection', 'recipeSection', 'expiredSection'];

// One DOM write for the Studio flush. Keys: a property ('textContent',
// 'disabled', 'hidden', 'inert', 'checked', 'title'), '@attr' (null removes
// it), '.class' (toggled by truthiness), 'style.prop' or 'dataset.key'
// (undefined deletes it).
function writeValue(el, key, value) {
  if (key[0] === '@') {
    if (value == null) el.removeAttribute(key.slice(1));
    else el.setAttribute(key.slice(1), value);
  } else if (key[0] === '.') el.classList.toggle(key.slice(1), Boolean(value));
  else if (key.startsWith('style.')) el.style[key.slice(6)] = value;
  else if (key.startsWith('dataset.')) {
    if (value === undefined) delete el.dataset[key.slice(8)];
    else el.dataset[key.slice(8)] = value;
  } else el[key] = value;
}

const writeDirectly = (el, key, value) => { if (el) writeValue(el, key, value); };
const BOOLEAN_PROPERTIES = new Set(['disabled', 'hidden', 'inert', 'checked']);

// The same writes, made only where the live DOM differs. It compares with the
// element itself rather than a remembered last write, because legacy code
// still changes some of these nodes behind the flush's back. None of these
// reads forces layout.
export function createDiffedWriter() {
  const counters = { writes: 0 };
  function set(el, key, value) {
    if (!el) return false;
    let current;
    let next = value;
    if (key[0] === '@') {
      current = el.getAttribute(key.slice(1));
      next = value == null ? null : String(value);
    } else if (key[0] === '.') {
      current = el.classList.contains(key.slice(1));
      next = Boolean(value);
    } else if (key.startsWith('style.')) current = el.style[key.slice(6)];
    else if (key.startsWith('dataset.')) {
      current = el.dataset[key.slice(8)];
      next = value === undefined ? undefined : String(value);
    } else {
      current = el[key];
      if (key === 'textContent' || key === 'title') next = String(value ?? '');
      else if (BOOLEAN_PROPERTIES.has(key)) next = Boolean(value);
    }
    if (current === next) return false;
    writeValue(el, key, next);
    counters.writes++;
    return true;
  }
  return { set, counters };
}

// sync() marks the chrome stale; every call in one synchronous burst becomes a
// single run at the next microtask checkpoint. That checkpoint comes before
// the next task, so inert and disabled still apply before a queued click; a
// requestAnimationFrame flush would not. flush() runs a pending one now, for
// callers that read the result in the same turn.
export function createCoalescedFlush(run, { schedule = queueMicrotask } = {}) {
  const counters = { syncs: 0, flushes: 0 };
  let dirty = false;
  let queued = false;
  const flushNow = () => {
    dirty = false;
    counters.flushes++;
    run();
  };
  return {
    counters,
    sync() {
      counters.syncs++;
      dirty = true;
      if (queued) return;
      queued = true;
      schedule(() => {
        queued = false;
        if (dirty) flushNow();
      });
    },
    flush() {
      if (dirty) flushNow();
    },
  };
}

// Keep switching feedback separate from background thumbnail work: a tile can
// have its canonical preview ready while its full editor source is still loading.
// The Studio flush passes its diffed writer, and `rows: false` when neither the
// target, the current photo, the rendered rows nor the language changed.
export function syncPhotoSwitchFeedback({ state, document, text, rows = true, set = writeDirectly, presentation = null }) {
  const item = document.body.dataset.photoSwitching === 'true'
    && state.fileQueue.includes(state.photoSwitchTarget) ? state.photoSwitchTarget : null;
  const message = item ? text(state.photoSwitchPhase === 'preparing' ? 'preparingPhoto' : 'openingPhoto')
    .replace('{name}', item.file.name) : '';
  set(document.getElementById('studioPhotoSwitchFeedback'), 'hidden', !item);
  // A presentation belongs to exactly one target and ends with the veil.
  if (presentation && presentation.target !== item) presentation.clear(set);
  else presentation?.relabel(set);
  set(document.getElementById('studioPhotoSwitchMessage'), 'textContent', message);
  set(document.getElementById('studioPhotoSwitchHint'), 'textContent', item ? text('photoSwitchHint') : '');
  set(document.getElementById('canvasContainer'), '@aria-busy', String(Boolean(item)));
  if (!rows) return item ? { item, message } : null;
  for (const button of document.querySelectorAll('#fileListItems .file-list-name')) {
    const target = Boolean(item && state.fileQueue[Number(button.dataset.index)] === item);
    set(button, 'dataset.photoSwitchTarget', target ? 'true' : undefined);
    // The list renderer memoizes its last active index. Immediate feedback
    // changes the DOM between list renders, so also reconcile on cleanup:
    // returning to the outgoing photo may otherwise be a memoized no-op.
    const active = item ? target : Number(button.dataset.index) === state.currentFileIndex;
    set(button.closest('.file-list-item'), '.active', active);
    set(button, '@aria-current', active ? 'true' : null);
    const previewPending = button.dataset.previewState === 'pending';
    set(button, '@aria-busy', String(target || previewPending));
    let badge = button.querySelector('.file-list-switch-state');
    if (target && !badge) {
      badge = document.createElement('span');
      badge.className = 'file-list-switch-state';
      button.append(badge);
    }
    if (badge) {
      set(badge, 'hidden', !target);
      set(badge, 'textContent', target ? text('photoSwitchTile') : '');
    }
  }
  return item ? { item, message } : null;
}

// The shared strip/grid control changes list order only. Synchronizing its
// state never dispatches change, so language and processing updates cannot
// accidentally reorder the roll or start photo activation.
export function createPhotoSortControl({ select, onSortFiles }) {
  select.value = DEFAULT_FILE_LIST_SORT;
  select.addEventListener('change', () => {
    if (!select.disabled) onSortFiles?.(normalizeFileListSort(select.value));
  });
  return {
    // Writes only what differs; returns the number of writes.
    sync({ state, busy, photoSwitching, exportLocked }) {
      let writes = 0;
      const value = normalizeFileListSort(state.fileListSort);
      if (select.value !== value) { select.value = value; writes++; }
      const disabled = !state.fileQueue.length || Boolean(state.cropping || exportLocked || (busy && !photoSwitching));
      if (select.disabled !== disabled) { select.disabled = disabled; writes++; }
      return writes;
    },
  };
}

export function mountStudioWorkspace({ getState, getLanguage, getText, isExportLocked, isCropAreaDetecting = () => false, onTabSelect = () => {}, onStyle, onReset, onResetAll, onRestart, onNewSession, onSync, onSyncCrop = () => {}, onSortFiles, onRetry, onConfirm, onExportBorder, onFloatLab, onAutoCrop, onRestoreFrame, onConfirmAnalysis, onSplitScans, onMergeShots, onLoupe, onScan, onSaveProject, onOpenProject, onRestoreProject, onExpiredMode, onColorCorrect = () => {}, onColorCorrectRoll = () => {}, colorCorrectRollDiffers = () => false }) {
  const $ = id => document.getElementById(id);
  const t = key => (studioText[getLanguage()] || studioText.en)[key];
  const move = (id, target) => target.append($(id));
  const body = document.body;
  // Every Studio chrome write goes through this, so a flush with nothing to
  // change touches no DOM.
  const writer = createDiffedWriter();
  const set = writer.set;
  body.classList.add('studio');
  // A compact screen (a phone in any shell, a short window) opens with Photos
  // collapsed so the photo gets the room; Photos expands the strip on demand.
  if (window.matchMedia?.('(max-width: 700px), (max-height: 540px)').matches) {
    body.classList.add('studio-strip-hidden');
  }
  const header = $('studioHeader');
  header.className = 'studio-header';
  header.innerHTML = `
    <div class="studio-brand"><span class="studio-mark">NeoAnalogLab</span><span>Negative Converter</span></div>
    <nav id="studioPublicLinks" class="studio-public-links"></nav>
    <nav class="studio-actions"><button id="studioAdd" type="button" data-studio="add"></button><button id="studioLoupe" type="button" data-studio="loupe"></button><button id="studioScan" type="button" data-studio="scan" hidden></button><span id="studioHistory"></span><div id="studioExport"></div>
      <details id="studioMenu"><summary data-studio="menu"></summary><div class="studio-menu-content"><div id="studioLanguages"></div><div id="studioLinks"></div><button id="studioMenuCheckUpdate" type="button" data-i18n="desktopUpdateCheckMenu" hidden></button><button id="studioExpiredMode" type="button"></button><button id="studioMenuScan" type="button" data-studio="scanMenu" hidden></button><button id="studioNewSession" type="button" data-studio="newSession"></button></div></details>
    </nav>`;
  body.prepend(header);
  // GitHub はヘルプ内ではなく、編集中も常に見えるトップバーに置く。
  const github = document.querySelector('.github-link');
  if (github) {
    $('studioMenu').before(github);
    const link = github.querySelector('.github-star-btn-main');
    for (const node of link.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) node.textContent = '';
    }
    const label = document.createElement('span');
    label.className = 'studio-github-label';
    label.textContent = 'GitHub';
    link.append(label);
    link.setAttribute('aria-label', 'GitHub: NegativeConverter');
  }
  move('headerExportProgress', header);
  move('undoBtn', $('studioHistory'));
  move('redoBtn', $('studioHistory'));
  $('studioExport').append(document.querySelector('.export-dropdown'));
  let advancedPanels = false;
  try { advancedPanels = localStorage.getItem('nc_advanced_panels_v1') === 'on' || (!localStorage.getItem('nc_advanced_panels_v1') && localStorage.getItem('nc_paradigm_v1') === 'enlarger'); } catch {}
  const advancedButton = document.createElement('button');
  advancedButton.id = 'studioAdvancedPanels'; advancedButton.type = 'button';
  advancedButton.className = 'studio-advanced-toggle';
  advancedButton.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/><circle cx="7" cy="5" r="2"/><circle cx="13" cy="10" r="2"/><circle cx="8" cy="15" r="2"/></svg><span data-i18n="advancedPanels">Advanced</span><i class="studio-toggle-indicator" aria-hidden="true"></i>';
  $('studioMenu').querySelector('.studio-menu-content').prepend(advancedButton);
  advancedButton.addEventListener('click', () => {
    advancedPanels = !advancedPanels;
    try { localStorage.setItem('nc_advanced_panels_v1', advancedPanels ? 'on' : 'off'); } catch {}
    applyPanelRelevance(getState());
  });
  const advancedLabel = advancedButton.querySelector('span');
  const relevanceNodes = new Map();
  const relevanceNode = id => {
    if (!relevanceNodes.get(id)) relevanceNodes.set(id, $(id));
    return relevanceNodes.get(id);
  };
  let consoleJumps = [];
  function applyPanelRelevance(state) {
    set(advancedButton, '@aria-pressed', String(advancedPanels));
    set(advancedLabel, 'textContent', getText?.('advancedPanels') || 'Advanced');
    const visible = panelRelevance({
      filmType: state.filmType, positiveMode: state.positiveMode,
      expiredEnabled: state.expiredEnabled || state.expiredSession,
      sourceKind: inferSourceKind({ ...state.loadedFile, name: state.loadedFile?.name, type: state.loadedFile?.type, make: state.rawMetadata?.cameraMaker, model: state.rawMetadata?.cameraModel }),
      fileCount: state.fileQueue.length, hasRebate: state.filmEdge?.found || state.sprocketPreviewEnabled || state.exportSprocketHolesEnabled,
    }, { advanced: advancedPanels, active: {
      studioFlatField: Boolean(state.flatFieldId || Object.keys(state.flatFields || {}).length),
      studioLabMatch: Boolean(state.look), paperSection: state.corePaper && state.corePaper !== 'none',
      enlargerSection: state.controlParadigm === 'enlarger',
      studioDodgeBurn: Boolean(state.localExposure?.strokes?.length),
      studioTestStrip: Boolean(relevanceNode('testStripTiles')?.children.length),
    } });
    for (const [id, show] of Object.entries(visible)) set(relevanceNode(id), 'hidden', !show);
    for (const button of consoleJumps) set(button, 'hidden', !visible.consoleSection);
  }
  const exportSettings = document.createElement('details');
  exportSettings.id = 'studioExportSettings';
  exportSettings.innerHTML = '<summary><span data-studio="exportSettings"></span><small id="studioExportSummary"></small></summary>';
  const exportLabel = exportSettings.querySelector('small');
  ['.export-format-section', '#exportBitDepthSection', '#exportColorSpaceSection', '#exportHdrGainMapSection', '#exportQualitySection'].forEach(selector => {
    exportSettings.append(document.querySelector(selector));
  });
  $('exportSingleBtn').before(exportSettings);
  const floatLab = document.createElement('button');
  floatLab.type = 'button';
  floatLab.id = 'openFloatLab';
  floatLab.className = 'export-dropdown-item';
  floatLab.dataset.studio = 'floatLab';
  floatLab.addEventListener('click', () => {
    if (isExportLocked()) return;
    $('exportDropdownMenu').classList.remove('show');
    onFloatLab?.();
  });
  $('exportDropdownMenu').append(floatLab);
  const exportBorder = document.createElement('label');
  exportBorder.className = 'studio-export-border';
  exportBorder.innerHTML = '<input type="checkbox" id="studioExportBorder"><span data-studio="borderExport"></span>';
  $('exportDropdownMenu').prepend(exportBorder);
  exportBorder.addEventListener('click', event => event.stopPropagation());
  $('studioExportBorder').addEventListener('change', event => onExportBorder(event.target.checked));
  exportSettings.addEventListener('click', event => event.stopPropagation());
  const mobileHistory = document.createElement('div');
  mobileHistory.id = 'studioMobileHistory';
  mobileHistory.innerHTML = '<button type="button" id="studioUndo" data-studio="undo"></button><button type="button" id="studioRedo" data-studio="redo"></button>';
  $('studioLanguages').before(mobileHistory);
  $('studioUndo').addEventListener('click', () => $('undoBtn').click());
  $('studioRedo').addEventListener('click', () => $('redoBtn').click());
  const languages = document.querySelector('.lang-btn')?.parentElement;
  if (languages) $('studioLanguages').append(languages);
  move('buildBadge', $('studioLanguages'));
  ['offlineDownloadLink', 'feedbackBtn', 'privacyDetailsLink', 'shopLink'].forEach(id => move(id, $('studioPublicLinks')));
  if (document.documentElement?.classList.contains('shell-mobile')) {
    ['feedbackBtn', 'privacyDetailsLink'].forEach(id => move(id, $('studioLinks')));
  }
  const guide = document.querySelector('.header-site-links');
  if (guide) $('studioLinks').append(guide);
  // LibRaw (CDDL-1.0), musl and libomp are compiled into the apps; their
  // licences ask that recipients can find the notices and LibRaw's source.
  // A row of its own in the site links' style, opened in a new tab so the
  // session stays (the desktop app sends every link to the browser).
  // With a photo open the header is a work bar (add, history, export, menu):
  // the public links and GitHub wait in the menu and return to the header on
  // the empty Studio. The mobile shell keeps its own arrangement above.
  const menuLinks = document.createElement('div');
  menuLinks.id = 'studioMenuLinks';
  $('studioLinks').prepend(menuLinks);
  const mobileShell = Boolean(document.documentElement?.classList.contains('shell-mobile'));
  const headerLinks = ['offlineDownloadLink', 'feedbackBtn', 'privacyDetailsLink', 'shopLink'].map(id => $(id));
  let linksInMenu = false;
  const placeHeaderLinks = inMenu => {
    linksInMenu = inMenu;
    if (!mobileShell) for (const link of headerLinks) (inMenu ? menuLinks : $('studioPublicLinks')).append(link);
    if (github) { if (inMenu) menuLinks.append(github); else $('studioMenu').before(github); }
  };
  const notices = document.createElement('div');
  notices.className = 'header-site-links';
  notices.innerHTML = '<a id="studioNotices" href="./licenses/raw-decoder-notices.txt" target="_blank" rel="noopener" data-i18n="navThirdPartyNotices"></a>';
  // setLanguage ran before the Studio was mounted; later switches reach the data-i18n.
  notices.firstChild.textContent = getText?.('navThirdPartyNotices') || 'Third-party notices';
  $('studioLinks').append(notices);

  const welcome = $('studioWelcome');
  const importActions = document.createElement('div');
  importActions.className = 'studio-import-actions';
  welcome.after(importActions);
  ['uploadBtn', 'uploadFolderBtn', 'uploadExpiredBtn', 'uploadScanBtn'].forEach(id => move(id, importActions));
  // The recovery copy's way back from the empty Studio, where a restarted
  // page (a crash, an iOS memory kill) lands: the Batch tools that also offer
  // it sit in the filmstrip, which only shows once photos are in.
  const welcomeRestore = document.createElement('p');
  welcomeRestore.id = 'studioWelcomeRestore';
  welcomeRestore.className = 'studio-welcome-restore';
  welcomeRestore.hidden = true;
  welcomeRestore.innerHTML = '<span data-studio="restoreNotice"></span><button id="studioWelcomeRestoreBtn" type="button" data-studio="restoreProject"></button>';
  welcomeRestore.querySelector('button').addEventListener('click', () => onRestoreProject?.({ pickOriginals: true }));
  importActions.before(welcomeRestore);
  const batchHint = document.createElement('p');
  batchHint.className = 'studio-import-hint';
  batchHint.dataset.studio = 'importBatch';
  importActions.after(batchHint);
  const formatNote = document.createElement('p');
  formatNote.className = 'studio-formats';
  formatNote.dataset.studio = 'formats';
  $('uploadPlaceholder').append(formatNote);
  const makeAutoCropOption = id => {
    const label = document.createElement('label');
    label.className = 'studio-auto-crop';
    label.innerHTML = `<input type="checkbox" id="${id}" checked><span data-studio="autoCrop"></span>`;
    label.querySelector('input').addEventListener('change', event => onAutoCrop(event.target.checked));
    return label;
  };
  $('uploadPlaceholder').append(makeAutoCropOption('studioImportAutoCrop'));
  const scanOption = document.createElement('label');
  scanOption.className = 'studio-auto-crop';
  scanOption.innerHTML = '<input type="checkbox" id="studioScanChannels" autocomplete="off"><span data-studio="scanChannels"></span>';
  $('uploadPlaceholder').append(scanOption);
  $('uploadPlaceholder').append($('uploadPlaceholder').querySelector('.upload-privacy-note'));
  const discovery = welcome.querySelector('.studio-discovery');
  if (discovery) $('uploadPlaceholder').append(discovery);

  const panel = $('controlsPanel');
  const tabs = document.createElement('div');
  tabs.className = 'studio-tabs';
  tabs.setAttribute('role', 'tablist');
  const panes = {};
  // 'expired' is the separate flow for aged rolls; its tab only shows while
  // the session or the current photo uses the rescue.
  for (const key of ['expired', 'edit', 'composition', 'repair', 'border', 'conversion']) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `studioTab-${key}`;
    tab.dataset.studio = key;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `studioPane-${key}`);
    tab.addEventListener('click', () => selectTab(key));
    tabs.append(tab);
    const pane = document.createElement('section');
    pane.id = `studioPane-${key}`;
    pane.className = 'studio-pane';
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-labelledby', tab.id);
    pane.tabIndex = 0;
    panel.append(pane);
    panes[key] = pane;
  }
  panel.prepend(tabs);
  const panelHeader = document.createElement('div'); panelHeader.className = 'studio-panel-options';
  panelHeader.append(advancedButton); tabs.after(panelHeader);
  const quickColor = document.createElement('nav');
  quickColor.className = 'studio-color-jumps';
  quickColor.innerHTML = '<button type="button" data-jump="consoleSection">CMYD</button><button type="button" data-jump="studioBasic" data-studio="basic"></button><button type="button" data-jump="studioCurves" data-studio="curves"></button>';
  quickColor.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    const target = $(button.dataset.jump);
    if (target.tagName === 'DETAILS') target.open = true;
    target.scrollIntoView({ block: 'start' });
  }));
  consoleJumps = [...quickColor.querySelectorAll('[data-jump="consoleSection"]')];
  panelHeader.prepend(quickColor);
  let activeTab = 'edit';
  function selectTab(key) {
    activeTab = key;
    for (const [name, pane] of Object.entries(panes)) {
      pane.hidden = name !== key;
      $(`studioTab-${name}`).setAttribute('aria-selected', String(name === key));
      $(`studioTab-${name}`).tabIndex = name === key ? 0 : -1;
    }
    quickColor.hidden = key !== 'edit';
    panel.scrollTop = 0;
    onTabSelect(key);
  }
  tabs.addEventListener('keydown', event => {
    const keys = Object.keys(panes).filter(key => !$(`studioTab-${key}`).hidden);
    let index = Math.max(0, keys.indexOf(activeTab));
    if (event.key === 'ArrowRight') index = (index + 1) % keys.length;
    else if (event.key === 'ArrowLeft') index = (index + keys.length - 1) % keys.length;
    else if (event.key === 'Home') index = 0;
    else if (event.key === 'End') index = keys.length - 1;
    else return;
    event.preventDefault();
    selectTab(keys[index]);
    $(`studioTab-${keys[index]}`).focus();
  });
  move('histogramContainer', panes.edit);
  const basic = document.createElement('section');
  basic.id = 'studioBasic';
  basic.className = 'studio-basic';
  basic.innerHTML = `<fieldset id="studioColorControls"><legend class="studio-section-label" data-studio="look"></legend>
    <div class="studio-looks">${[['standard', 'natural'], ['warm', 'warm'], ['frontier', 'frontier'], ['noritsu', 'noritsu']].map(([model, key]) => `<button type="button" data-model="${model}" aria-pressed="false"><span class="studio-look-swatch ${model}" aria-hidden="true"></span><span data-studio="${key}"></span></button>`).join('')}</div>
    <h3 class="studio-section-label" data-studio="basic"></h3><div id="studioSliders"></div>
    <div class="studio-color-actions" id="studioColorActions"><button id="studioReset" type="button" data-studio="reset"></button></div>
    </fieldset><p id="studioSampleHint" role="status" data-studio="sampleHint" hidden></p>`;
  panes.edit.append(basic);
  const sliderLabels = { coreExposure: 'brightness', coreContrast: 'contrast', coreTemperature: 'temperature', coreTint: 'tint', coreCyan: 'cyan', coreSaturation: 'saturation' };
  for (const [id, key] of Object.entries(sliderLabels)) {
    const control = $(id).closest('.slider-control');
    $(id + 'Label').dataset.studio = key;
    $('studioSliders').append(control);
    if (id === 'coreTemperature' || id === 'coreTint') {
      const ends = document.createElement('div');
      ends.className = 'studio-slider-ends';
      ends.innerHTML = id === 'coreTemperature'
        ? '<span data-studio="cool"></span><span data-studio="warmEnd"></span>'
        : '<span data-studio="green"></span><span data-studio="magenta"></span>';
      control.append(ends);
    }
  }
  move('sampleWBBtn', $('studioColorActions'));
  $('sampleWBBtn').dataset.studio = 'balance';

  // Enlarger paradigm (filtration, stops, grade) lives beside the digital
  // sliders; the toggle inside it switches body.studio-enlarger.
  $('studioSliders').after($('enlargerSection'));
  const makeDrawer = (target, id, label, items, hint) => {
    const drawer = document.createElement('details');
    drawer.id = id;
    drawer.className = 'studio-drawer';
    drawer.innerHTML = `<summary data-studio="${label}"></summary><div class="studio-drawer-body">${hint ? `<p class="studio-drawer-hint" data-studio="${hint}"></p>` : ''}</div>`;
    target.append(drawer);
    items.forEach(item => move(item, drawer.lastElementChild));
    return drawer;
  };
  panes.edit.insertBefore($('consoleSection'), basic);
  // The automatic colour correction is the user's choice: the photo's
  // switch, ahead of the manual CMYD controls, and the same choice for the
  // whole roll once the open photo differs from it.
  const colorCorrection = document.createElement('section');
  colorCorrection.className = 'studio-color-correction';
  colorCorrection.innerHTML = `<button type="button" id="studioColorCorrect" aria-pressed="false" aria-describedby="studioColorCorrectHint">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.6 6.4L21 12l-6.4 2.6L12 21l-2.6-6.4L3 12l6.4-2.6Z"/><path d="M20 2v4M18 4h4"/></svg>
    <span data-studio="colorCorrect"></span></button>
    <p id="studioColorCorrectHint" data-studio="colorCorrectHint"></p>
    <p id="studioColorCorrectStatus" role="status" data-studio="colorCorrectApplied" hidden></p>
    <button type="button" id="studioColorCorrectRoll" data-studio="colorCorrectRollOn" hidden></button>`;
  panes.edit.insertBefore(colorCorrection, $('consoleSection'));
  makeDrawer(panes.edit, 'studioTestStrip', 'testStrip', ['testStripSection']);
  makeDrawer(panes.edit, 'studioLabMatch', 'labMatch', ['labMatchSection']);
  makeDrawer(panes.edit, 'studioMetadata', 'metadata', ['metadataSection'], 'metadataHint');
  makeDrawer(panes.edit, 'studioRecipe', 'recipe', ['recipeSection'], 'recipeHint');
  const curve = makeDrawer(panes.edit, 'studioCurves', 'curves', []);
  curve.lastElementChild.append($('curveCanvas').closest('.control-group'));
  const looks = makeDrawer(panes.edit, 'studioLooks', 'looks', []);
  looks.lastElementChild.append($('coreColorModelStep2').closest('.control-group'));
  move('cmySection', looks.lastElementChild);
  move('paperSection', looks.lastElementChild);
  makeDrawer(panes.edit, 'studioMore', 'more', ['toneSection', 'colorSection', 'additionalSection']);
  $('additionalSection').querySelector('.section-title').dataset.studio = 'fine';
  const composition = panes.composition;
  composition.innerHTML = '<p class="studio-pane-hint" data-studio="compositionHint"></p><div class="studio-tool-actions" id="studioGeometryActions"></div>';
  composition.prepend(makeAutoCropOption('studioAutoCrop'));
  const restoreFrame = document.createElement('button');
  restoreFrame.type = 'button';
  restoreFrame.id = 'studioRestoreFrame';
  restoreFrame.className = 'toolbar-btn';
  restoreFrame.dataset.studio = 'restoreFrame';
  restoreFrame.addEventListener('click', onRestoreFrame);
  $('studioGeometryActions').append(restoreFrame);
  const analysisButton = document.createElement('button');
  analysisButton.type = 'button';
  analysisButton.id = 'studioConfirmAnalysis';
  analysisButton.className = 'toolbar-btn';
  analysisButton.dataset.studio = 'confirmAnalysis';
  analysisButton.addEventListener('click', onConfirmAnalysis);
  composition.append(analysisButton);
  const analysisStatus = document.createElement('p');
  analysisStatus.id = 'studioAnalysisStatus';
  analysisStatus.className = 'studio-pane-hint';
  analysisStatus.setAttribute('role', 'status');
  composition.append(analysisStatus);
  // Rotate and mirror stay in the viewer toolbar, which is always in view.
  for (const [key, source] of [['crop', 'cropBtn']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toolbar-btn';
    button.dataset.i18n = key;
    button.textContent = $(source).textContent.trim();
    button.dataset.studioProxy = source;
    button.addEventListener('click', () => $(source).click());
    $('studioGeometryActions').append(button);
  }
  move('autoFrameBtn', $('studioGeometryActions'));
  move('autoFrameSelectedBtn', $('studioGeometryActions'));
  makeDrawer(composition, 'studioAutoFrame', 'autoFrame', ['autoFrameSettingsSection']);
  move('aiBrushSection', panes.repair);
  move('dustRemovalSection', panes.repair);
  // Focus recovery is a repair of its own, not a kind of dust cleanup: its
  // slider leaves the Cleanup section's markup for a block beside it.
  const focusSection = document.createElement('div');
  focusSection.id = 'studioFocusSection';
  focusSection.className = 'control-section';
  focusSection.innerHTML = '<div class="control-group"></div>';
  focusSection.firstChild.append($('focusRecoveryGroup'));
  panes.repair.append(focusSection);
  makeDrawer(panes.repair, 'studioDodgeBurn', 'dodgeBurn', ['dodgeBurnSection']);
  makeDrawer(panes.repair, 'studioFlatField', 'flatField', ['flatFieldSection']);
  const lens = makeDrawer(panes.repair, 'studioLens', 'lens', []);
  lens.lastElementChild.append($('lensCorrectionPanel').closest('.control-group'));
  const applyLens = document.createElement('button');
  applyLens.type = 'button';
  applyLens.id = 'studioApplyLens';
  applyLens.className = 'toolbar-btn';
  applyLens.dataset.studio = 'retry';
  applyLens.addEventListener('click', onRetry);
  lens.lastElementChild.append(applyLens);
  panes.border.innerHTML = '<p class="studio-pane-hint" data-studio="borderHint"></p><div id="studioBorderActions" class="studio-tool-actions"></div><p class="studio-pane-hint" data-studio="borderScope"></p>';
  move('sprocketPreviewBtn', $('studioBorderActions'));
  $('sprocketPreviewBtn').querySelector('span').dataset.studio = 'borderPreview';
  move('exportSprocketBtn', $('studioBorderActions'));
  $('exportSprocketBtn').dataset.studio = 'borderExportAction';
  move('sprocketSettingsSection', panes.border);
  panes.conversion.innerHTML = '<p class="studio-pane-hint" data-studio="conversionHint"></p>';
  move('filmSettingsSection', panes.conversion);
  move('advancedSection', panes.conversion);
  panes.expired.innerHTML = '<p class="studio-pane-hint" data-studio="expiredHint"></p>';
  move('expiredSection', panes.expired);
  $('studioExpiredMode').addEventListener('click', () => { $('studioMenu').open = false; onExpiredMode?.(); });
  const retry = document.createElement('button');
  retry.id = 'studioRetry';
  retry.type = 'button';
  retry.dataset.studio = 'retry';
  panes.conversion.append(retry);
  const resetAll = document.createElement('button');
  resetAll.type = 'button';
  resetAll.id = 'studioResetAll';
  resetAll.className = 'toolbar-btn';
  resetAll.dataset.studio = 'resetAll';
  resetAll.addEventListener('click', async () => {
    if (await onConfirm(t('fullResetConfirm'))) onResetAll();
  });
  panes.conversion.append(resetAll);
  const restart = document.createElement('button');
  restart.type = 'button';
  restart.id = 'studioRestart';
  restart.className = 'toolbar-btn';
  restart.dataset.studio = 'restart';
  restart.addEventListener('click', async () => {
    if (await onConfirm(t('restartConfirm'))) onRestart();
  });
  panes.conversion.append(restart);

  const status = document.createElement('div');
  status.className = 'studio-image-status';
  status.innerHTML = `<span id="studioStatus" role="status"></span><span id="studioFilename"></span><button id="studioFrameNotice" type="button" hidden></button><button id="studioBorderPreviewOff" type="button" data-studio="borderPreviewOff" hidden></button><button id="studioTogglePanel" type="button" aria-controls="controlsPanel" aria-expanded="true"></button>`;
  // The film border preview holds for every photo until it is turned off,
  // from a tab that may no longer be open: the viewer names it while it is on.
  status.querySelector('#studioBorderPreviewOff').addEventListener('click', () => $('sprocketPreviewBtn').click());
  status.querySelector('#studioFrameNotice').addEventListener('click', () => {
    body.classList.remove('studio-panel-hidden');
    panel.hidden = false;
    selectTab('composition');
    $('studioTab-composition').focus();
    syncLayout();
  });
  document.querySelector('.preview-section').prepend(status);
  status.after(status.querySelector('#studioTogglePanel'));
  const photoSwitchFeedback = document.createElement('div');
  photoSwitchFeedback.id = 'studioPhotoSwitchFeedback';
  photoSwitchFeedback.hidden = true;
  photoSwitchFeedback.setAttribute('role', 'status');
  photoSwitchFeedback.setAttribute('aria-live', 'polite');
  photoSwitchFeedback.setAttribute('aria-atomic', 'true');
  // The live region announces the message only; the image surfaces and the
  // " · preview" chip suffix are presentational.
  photoSwitchFeedback.innerHTML = '<canvas class="studio-photo-switch-image" data-surface="image" aria-hidden="true" hidden></canvas><img class="studio-photo-switch-image" data-surface="thumbnail" alt="" hidden><canvas class="studio-photo-switch-image" data-surface="bitmap" aria-hidden="true" hidden></canvas><div class="studio-photo-switch-card"><span class="studio-photo-switch-indicator" aria-hidden="true"></span><strong id="studioPhotoSwitchMessage"></strong><span class="studio-photo-switch-provisional" aria-hidden="true"></span><p id="studioPhotoSwitchHint"></p></div>';
  const photoSwitchPresentation = createPhotoSwitchPresentation(photoSwitchFeedback, { label: () => ' · ' + t('provisionalPreview') });
  // The viewer remains visible, but dragging/clicking its loading surface must
  // not pan, sample or repair the outgoing photo underneath it.
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'wheel']) {
    photoSwitchFeedback.addEventListener(type, event => {
      event.preventDefault();
      event.stopPropagation();
    }, { passive: false });
  }
  $('canvasContainer').append(photoSwitchFeedback);
  const strip = document.createElement('section');
  strip.className = 'studio-filmstrip';
  strip.id = 'studioFilmstrip';
  strip.innerHTML = `<div class="studio-strip-header"><button id="studioToggleStrip" type="button" aria-controls="fileListSection" aria-expanded="true" data-studio="photos"></button><button id="studioToggleLightTable" type="button" aria-pressed="false" data-studio="lightTable"></button><label class="studio-photo-sort" for="studioPhotoSort"><span data-studio="photoSort"></span><select id="studioPhotoSort"><option value="modified-desc" data-studio="sortModifiedDesc"></option><option value="modified-asc" data-studio="sortModifiedAsc"></option><option value="name-asc" data-studio="sortNameAsc"></option><option value="name-desc" data-studio="sortNameDesc"></option></select></label><button id="studioReviewFilter" type="button" aria-pressed="false" hidden></button><span id="studioSelection"></span><button id="studioSync" type="button" data-studio="sync"></button><button id="studioSyncCrop" type="button" data-studio="syncCrop"></button><details id="studioBatchMenu"><summary data-studio="batch"></summary><div class="studio-batch-content"><p data-studio="batchHint"></p><div id="studioBatchActions"></div><p data-studio="mergeHint"></p><button id="studioMergeAverage" type="button" data-studio="mergeAverage"></button><button id="studioMergeHdr" type="button" data-studio="mergeHdr"></button><p data-studio="splitHint"></p><label><span data-studio="splitTrim"></span> <input id="studioSplitTrim" type="range" min="0" max="10" step="0.1" value="1.2"><output for="studioSplitTrim">1.2%</output></label><label><input id="studioSplitDevelop" type="checkbox" checked> <span data-studio="splitDevelop"></span></label><button id="studioSplitScans" type="button" data-studio="splitScans"></button><p data-studio="projectHint"></p><button id="studioSaveProject" type="button" data-studio="saveProject"></button><button id="studioOpenProject" type="button" data-studio="openProject"></button><button id="studioRestoreProject" type="button" data-studio="restoreProject" hidden></button><button id="studioClearQueue" type="button" data-studio="clearQueue"></button></div></details></div>`;
  const splitTrim = strip.querySelector('#studioSplitTrim');
  splitTrim.addEventListener('input', () => { splitTrim.nextElementSibling.value = splitTrim.value + '%'; });
  document.querySelector('.app-main').append(strip);
  move('fileListSection', strip);
  const photoSort = createPhotoSortControl({ select: $('studioPhotoSort'), onSortFiles });
  $('studioSync').title = t('syncHint');
  $('studioSyncCrop').title = t('syncCropHint');
  move('saveSettingsBtn', $('studioBatchActions'));
  move('applyToSelectedBtn', $('studioBatchActions'));
  $('saveSettingsBtn').dataset.studio = 'saveSettings';
  $('applyToSelectedBtn').dataset.studio = 'allSettings';
  $('studioClearQueue').addEventListener('click', async () => {
    if (await onConfirm(t('clearConfirm'))) $('clearFileListBtn').click();
  });
  $('studioSplitScans').addEventListener('click', () => { $('studioBatchMenu').open = false; onSplitScans?.(); });
  for (const [id, mode] of [['studioMergeAverage', 'average'], ['studioMergeHdr', 'hdr']]) {
    $(id).addEventListener('click', () => { $('studioBatchMenu').open = false; onMergeShots?.(mode); });
  }
  $('studioSaveProject').addEventListener('click', () => { $('studioBatchMenu').open = false; onSaveProject?.(); });
  $('studioOpenProject').addEventListener('click', () => { $('studioBatchMenu').open = false; onOpenProject?.(); });
  $('studioRestoreProject').addEventListener('click', () => { $('studioBatchMenu').open = false; onRestoreProject?.(); });
  $('studioNewSession').addEventListener('click', async () => {
    if (!getState().originalImageData || await onConfirm(t('newConfirm'))) onNewSession();
  });
  const togglePanel = $('studioTogglePanel');
  const toggleStrip = $('studioToggleStrip');
  const toggleLightTable = $('studioToggleLightTable');
  // Layout changes need no event: main.js observes the elements whose size
  // matters (viewer, histogram, curve).
  const syncLayout = () => {
    const panelHidden = body.classList.contains('studio-panel-hidden');
    const stripHidden = body.classList.contains('studio-strip-hidden');
    set(panel, 'hidden', panelHidden);
    set(togglePanel, 'textContent', t(panelHidden ? 'showPanel' : 'hidePanel'));
    set(togglePanel, '@aria-expanded', String(!panelHidden));
    set(toggleStrip, '@aria-expanded', String(!stripHidden));
    set(toggleStrip, 'title', t(stripHidden ? 'showStrip' : 'hideStrip'));
    const lightTable = body.classList.contains('studio-lighttable');
    set(toggleLightTable, '@aria-pressed', String(lightTable));
    set(toggleLightTable, 'dataset.studio', lightTable ? 'stripView' : 'lightTable');
    set(toggleLightTable, 'textContent', t(lightTable ? 'stripView' : 'lightTable'));
    set(toggleLightTable, 'title', t('lightTableHint'));
  };
  // The light table is the film strip grown into a grid: turning it on also
  // brings a hidden strip back.
  toggleLightTable.addEventListener('click', () => {
    const on = body.classList.toggle('studio-lighttable');
    if (on) body.classList.remove('studio-strip-hidden');
    syncLayout();
  });
  for (const [button, className] of [[togglePanel, 'studio-panel-hidden'], [toggleStrip, 'studio-strip-hidden']]) {
    button.addEventListener('click', () => {
      body.classList.toggle(className);
      syncLayout();
    });
  }

  $('studioAdd').addEventListener('click', () => $('addFilesToolbarBtn').click());
  $('studioLoupe').hidden = !(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  $('studioLoupe').addEventListener('click', () => onLoupe?.());
  // Shown by main.js where the shell can drive a camera (the `tether` capability).
  $('studioScan').addEventListener('click', () => onScan?.());
  $('studioReset').addEventListener('click', onReset);
  $('studioSync').addEventListener('click', onSync);
  $('studioColorCorrect').addEventListener('click', () => onColorCorrect());
  $('studioColorCorrectRoll').addEventListener('click', () => onColorCorrectRoll());
  $('studioSyncCrop').addEventListener('click', onSyncCrop);
  $('studioRetry').addEventListener('click', onRetry);
  basic.querySelectorAll('[data-model]').forEach(button => button.addEventListener('click', () => onStyle(button.dataset.model)));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      for (const id of ['studioMenu', 'studioBatchMenu']) {
        if ($(id).open && $(id).contains(document.activeElement)) $(id).querySelector('summary').focus();
        $(id).open = false;
      }
    }
  });
  document.addEventListener('click', event => {
    if (!$('studioMenu').contains(event.target)) $('studioMenu').open = false;
    if (!$('studioBatchMenu').contains(event.target)) $('studioBatchMenu').open = false;
  });
  selectTab('edit');
  // 新 UI へ部品を配置したら、受け渡し用の空コンテナーを破棄する。
  $('studioHeaderSource')?.remove();
  $('studioExportSource')?.remove();
  // The flush owns these labels. Their markup data-i18n would make
  // setLanguage write them as well.
  for (const id of ['exportBtn', 'exportSprocketBtn', 'exportSingleBtn']) $(id)?.removeAttribute('data-i18n');

  // Everything the flush writes, resolved once: Studio moves these elements
  // into place at mount and never recreates them.
  const node = Object.fromEntries(STUDIO_SYNC_IDS.map(id => [id, $(id)]));
  const sectionNodes = STUDIO_STEP3_SECTIONS.map(id => $(id));
  const panelBlocks = ['autoFrameSettingsSection', 'sprocketSettingsSection'].map(id => $(id));
  const proxies = [...document.querySelectorAll('[data-studio-proxy]')].map(button => [button, $(button.dataset.studioProxy)]);
  const lookButtons = [...basic.querySelectorAll('[data-model]')];
  const uploadText = node.uploadPlaceholder.querySelector('.upload-text');
  // syncPhotoSwitchFeedback's view of the document, with the cached lookups.
  const feedbackDocument = {
    body,
    getElementById: id => node[id] || $(id),
    querySelectorAll: selector => document.querySelectorAll(selector),
    createElement: tag => document.createElement(tag),
  };
  const privacyTitle = node.uploadPlaceholder.querySelector('[data-i18n="privacyBannerTitle"]');
  // [data-studio] nodes are created at mount only; collect them again when the
  // language changes, which is when setLanguage may have rewritten the markup.
  let studioNodes = [];
  let studioNodesLanguage = null;
  // Filmstrip rows are reconciled only when the switch target, the current
  // photo, the rendered rows (markRowsChanged) or the language changed.
  let rowsVersion = 0;
  let dustHinted = false;
  let rowsKey = [];
  let rowWalks = 0;
  let lastFlushWrites = 0;

  function flushNow() {
    const state = getState();
    const language = getLanguage();
    if (language !== studioNodesLanguage) {
      studioNodes = [...document.querySelectorAll('[data-studio]')];
      studioNodesLanguage = language;
    }
    const loaded = Boolean(state.originalImageData);
    const ready = loaded && state.currentStep >= 3 && Boolean(state.processedImageData);
    // The desktop hot-folder controls are created after mount.
    const watcher = node.studioWatchControls || (node.studioWatchControls = $('studioWatchControls'));
    const watchParent = loaded ? node.studioBatchActions : node.uploadPlaceholder;
    if (watcher && watcher.parentElement !== watchParent) { watchParent.append(watcher); writer.counters.writes++; }
    set(body, '.studio-loaded', loaded);
    if (loaded !== linksInMenu) { placeHeaderLinks(loaded); writer.counters.writes++; }
    set(body, '.studio-ready', ready);
    // The sampling hint names the kind of sample; the loop below writes it.
    set(node.studioSampleHint, 'dataset.studio', state.samplingMode === 'filmBase' ? 'baseSampleHint' : 'sampleHint');
    // What the roll's button would do: the open photo's choice for the roll.
    set(node.studioColorCorrectRoll, 'dataset.studio', state.expiredEnabled ? 'colorCorrectRollOn' : 'colorCorrectRollOff');
    for (const element of studioNodes) set(element, 'textContent', t(element.dataset.studio));
    // The tab belongs to the explicit session: outside it the rescue is the
    // Edit pane's colour correction switch, which needs no tab of its own.
    const expiredFlow = Boolean(state.expiredSession);
    set(body, '.studio-expired', expiredFlow);
    set(node['studioTab-expired'], 'hidden', !expiredFlow);
    if (!expiredFlow && activeTab === 'expired') selectTab('edit');
    set(node.studioExpiredMode, 'textContent', t(state.expiredSession ? 'expiredModeOff' : 'expiredModeOn'));
    set(node.studioExpiredMode, '@aria-pressed', String(Boolean(state.expiredSession)));
    const photoSwitching = body.dataset.photoSwitching === 'true';
    const target = photoSwitching && state.fileQueue.includes(state.photoSwitchTarget) ? state.photoSwitchTarget : null;
    const nextRowsKey = [target, state.currentFileIndex, rowsVersion, language];
    const rows = nextRowsKey.some((value, index) => value !== rowsKey[index]);
    rowsKey = nextRowsKey;
    if (rows) rowWalks++;
    const switching = syncPhotoSwitchFeedback({ state, document: feedbackDocument, text: t, rows, set, presentation: photoSwitchPresentation });
    // A RAW import opens through the veil before anything is decoded: lay
    // the viewer and filmstrip out instead of the empty state.
    set(body, '.studio-opening', !loaded && Boolean(switching));
    const busy = body.dataset.studioBusy === 'true' || Boolean(switching);
    const locked = busy || state.cropping || isExportLocked();
    for (const id of ['studioImportAutoCrop', 'studioAutoCrop']) set(node[id], 'checked', Boolean(state.autoFrame.onImport));
    set(node.studioRestoreFrame, 'disabled', !loaded || locked || !(state.cropRegion || state.rotationAngle || state.mirrored));
    const frameMeta = state.autoFrame.lastDiagnostics;
    // The provisional positive is shown while the frame detection finishes.
    const detecting = body.dataset.studioDetecting;
    // So is the one Apply Crop converts with the crop-area detection's miss
    // outcome (#245): until that detection ends, the outcome is not a
    // request to confirm the image area (R1-148).
    const areaDetecting = isCropAreaDetecting();
    const frameDetecting = detecting === 'frame' || areaDetecting;
    const areaReview = Boolean(frameMeta?.analysisNeedsReview) && !areaDetecting;
    // A photo restored without its original (#249) rebuilds it for a tool.
    const preparing = body.dataset.studioPreparing === 'original';
    set(node.studioConfirmAnalysis, 'disabled', !loaded || locked || state.cropping || busy);
    set(node.maskAreaBtn, 'disabled', !loaded || locked || state.cropping || busy);
    set(node.studioAnalysisStatus, 'textContent', t(areaReview ? 'analysisReview' : 'analysisHint'));
    set(node.studioFrameNotice, 'hidden', Boolean(switching) || !ready || (!preparing && !frameDetecting && !frameMeta?.importAuto) || Boolean(state.samplingMode));
    set(node.studioFrameNotice, 'textContent', t(preparing ? 'preparingOriginal' : frameDetecting ? 'detectingFrame' : areaReview ? 'analysisReview' : frameMeta?.appliedMode === 'crop' ? (frameMeta.filmEdges ? 'frameFilm' : 'frameApplied') : frameMeta?.frameIncomplete ? 'frameIncomplete' : frameMeta?.imageArea ? 'frameAnalysis' : 'frameReview'));
    set(node.studioFrameNotice, 'dataset.status', preparing ? 'preparing' : frameDetecting ? 'detecting' : frameMeta?.appliedMode || '');
    set(node.studioFrameNotice, 'disabled', Boolean(state.cropping || busy));
    set(node.studioBorderPreviewOff, 'hidden', !loaded || !state.sprocketPreviewEnabled || Boolean(state.cropping));
    set(node.studioBorderPreviewOff, 'disabled', Boolean(busy || node.sprocketPreviewBtn?.disabled));
    set(panel, 'inert', busy);
    // The toolbar (rotate, mirror, crop) and the brushes and samplers on the
    // photo edit it too, outside the panel: a photo's detection tail shows
    // it with no overlay over them. The container keeps zoom, pan and a
    // drop, which supersedes the photo as the filmstrip does.
    set(node.previewToolbar, 'inert', busy);
    set(node.canvasTransformWrapper, 'inert', busy);
    // Photo activation locks editing, not navigation: rapid browsing must
    // be able to supersede a slow decode, or the detection tail of a photo
    // already on screen, without touching the old photo.
    const navigable = body.dataset.photoSwitching === 'true' || Boolean(detecting);
    set(strip, 'inert', busy && !navigable);
    writer.counters.writes += photoSort.sync({ state, busy, photoSwitching: navigable, exportLocked: isExportLocked() });
    set(tabs, '@aria-label', t('tabs'));
    set(quickColor, '@aria-label', t('quickColor'));
    syncLayout();
    set(node.studioColorControls, 'disabled', Boolean(!ready || busy || state.cropping));
    set(node.studioHistory, 'hidden', !loaded);
    set(node.studioHistory, 'inert', busy);
    set(node.studioExport, 'hidden', !loaded);
    // Only the viewer-local live region announces a pending activation, so
    // assistive technology does not read two competing progress messages.
    set(node.studioStatus, '@aria-live', switching ? 'off' : 'polite');
    set(node.studioStatus, 'textContent', state.samplingMode
      ? t(state.samplingMode === 'filmBase' ? 'baseSampleHint' : 'sampleHint')
      : switching?.message || t(busy ? 'processing' : ready ? 'ready' : loaded ? 'failed' : 'empty'));
    // Which message it is, for the compact layout (studio.css): only "ready"
    // may give up its place beside a framing notice.
    set(node.studioStatus, 'dataset.state', state.samplingMode ? 'sampling' : switching ? 'switching'
      : busy ? 'busy' : ready ? 'ready' : loaded ? 'failed' : 'empty');
    set(node.studioFilename, 'textContent', switching?.item.file.name || state.loadedFile?.name || '');
    set(node.studioSampleHint, 'hidden', !state.samplingMode);
    const count = state.fileQueue.filter(item => item.selected).length;
    const otherSelected = state.fileQueue.some(item => item.selected && item.file !== state.loadedFile);
    set(node.studioSelection, 'textContent', t('selected').replace('{count}', count));
    set(node.studioSync, 'disabled', Boolean(!ready || busy || state.cropping || isExportLocked() || !otherSelected));
    set(node.studioSync, 'title', t('syncHint'));
    // The colour correction: pressed while the open photo has it, and the
    // roll's button only while the roll differs from this photo.
    const corrected = ready && Boolean(state.expiredEnabled);
    set(node.studioColorCorrect, 'disabled', Boolean(!ready || locked));
    set(node.studioColorCorrect, '@aria-pressed', String(corrected));
    set(node.studioColorCorrectStatus, 'hidden', !corrected || !state.expiredAnalysis);
    set(node.studioColorCorrectRoll, 'hidden', !ready || !colorCorrectRollDiffers());
    set(node.studioColorCorrectRoll, 'disabled', Boolean(!ready || locked));
    set(node.studioColorCorrectRoll, 'title', t('colorCorrectRollHint'));
    set(node.studioSyncCrop, 'disabled', Boolean(!ready || busy || state.cropping || isExportLocked() || !otherSelected));
    // One press cleans the open photo and the other selected ones (main.js: toggleDustForSelection).
    if (node.dustQuickBtn) set(node.dustQuickBtn, 'disabled', Boolean(!ready || busy || state.cropping || isExportLocked()));
    // Once per session, when the first photo is ready, the button blinks (studio-pixel.css).
    if (node.dustQuickBtn && !dustHinted && !node.dustQuickBtn.disabled) {
      dustHinted = true;
      const button = node.dustQuickBtn;
      button.classList.add('is-hinting');
      button.addEventListener('animationend', () => button.classList.remove('is-hinting'), { once: true });
    }
    set(node.studioSyncCrop, 'title', t('syncCropHint'));
    set(node.exportZipBtn, 'textContent', t('exportSelected').replace('{count}', count));
    set(node.exportSingleBtn, 'textContent', t(state.exportFormat === 'dng' ? 'exportCurrentDng' : 'exportCurrent'));
    set(node.exportAllBtn, 'textContent', t('exportIndividualSelected').replace('{count}', count));
    set(node.studioSelection, 'title', t('selectionHint'));
    set(node.studioUndo, 'disabled', busy || node.undoBtn.disabled);
    set(node.studioRedo, 'disabled', busy || node.redoBtn.disabled);
    set(node.studioRetry, 'disabled', Boolean(!loaded || busy || state.cropping));
    set(node.studioApplyLens, 'disabled', Boolean(!loaded || locked));
    set(node.studioResetAll, 'disabled', Boolean(!ready || locked));
    set(node.studioRestart, 'disabled', Boolean(!loaded || locked));
    set(node.exportSprocketBtn, 'disabled', Boolean(!ready || locked || state.exportFormat === 'dng'));
    set(exportLabel, 'textContent', exportSummary(state));
    set(node.studioExportBorder, 'checked', Boolean(state.exportSprocketHolesEnabled));
    set(node.studioExportBorder, 'disabled', Boolean(!ready || locked));
    set(node.studioClearQueue, 'disabled', Boolean(locked || !state.fileQueue.length));
    set(node.studioSaveProject, 'disabled', Boolean(locked || !state.fileQueue.length));
    set(node.studioOpenProject, 'disabled', Boolean(locked));
    set(node.studioRestoreProject, 'hidden', !state.projectRecoveryAvailable);
    set(node.studioWelcomeRestore, 'hidden', !state.projectRecoveryAvailable || state.fileQueue.length > 0);
    set(node.studioWelcomeRestoreBtn, 'disabled', Boolean(locked || state.mobileRecoveryRestoring));
    const mergeable = !locked && count >= 2 && count <= 5;
    set(node.studioMergeAverage, 'disabled', !mergeable);
    set(node.studioMergeHdr, 'disabled', !mergeable);
    set(node.studioSplitScans, 'disabled', locked || count < 1);
    set(node.studioNewSession, 'disabled', Boolean(locked));
    set(node.studioAdd, 'disabled', Boolean(locked));
    set(node.studioLoupe, 'disabled', Boolean(locked));
    set(node.studioLoupe, 'title', t('loupeHint'));
    set(node.studioScan, 'disabled', Boolean(locked));
    set(node.studioScan, 'title', t('scanHint'));
    set(togglePanel, 'disabled', Boolean(state.cropping));
    set(toggleStrip, 'disabled', Boolean(state.cropping));
    set(toggleLightTable, 'disabled', Boolean(state.cropping));
    // Sole writer of these two buttons' display in Studio.
    set(node.saveSettingsBtn, 'style.display', 'inline-flex');
    set(node.applyToSelectedBtn, 'style.display', 'inline-flex');
    set(node.saveSettingsBtn, 'disabled', Boolean(!ready || locked));
    set(node.applyToSelectedBtn, 'disabled', Boolean(!ready || locked || !otherSelected));
    for (const [button, source] of proxies) set(button, 'disabled', Boolean(!loaded || locked || source.disabled));
    // Sole writer of the export button's label and disabled state in Studio.
    set(node.exportBtn, 'disabled', Boolean(!ready || busy || state.cropping || isExportLocked()));
    set(node.exportBtn, 'textContent', t('export'));
    set(uploadText, '@hidden', '');
    set(privacyTitle, 'textContent', t('importHint'));
    for (const button of lookButtons) set(button, '@aria-pressed', String(state.coreColorModel === button.dataset.model));
    if (loaded) {
      set(panel, 'style.display', 'flex');
      set(node.filmSettingsSection, 'style.display', 'block');
      for (const section of panelBlocks) set(section, 'style.display', 'block');
      for (const section of sectionNodes) set(section, 'style.display', ready ? 'block' : 'none');
    }
    applyPanelRelevance(state);
  }

  const scheduler = createCoalescedFlush(() => {
    const before = writer.counters.writes;
    try {
      flushNow();
    } finally {
      lastFlushWrites = writer.counters.writes - before;
    }
  });

  return {
    text: t,
    selectTab,
    photoSwitchPresentation,
    sync: scheduler.sync,
    // Only the cold-switch announcement needs its writes in the same turn.
    flush: scheduler.flush,
    // The file list rendered: its rows may have been recreated or re-marked.
    markRowsChanged() {
      rowsVersion++;
    },
    debugCounters: () => ({ ...scheduler.counters, writes: writer.counters.writes, lastFlushWrites, rowWalks }),
  };
}
