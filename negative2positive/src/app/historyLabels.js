export function createHistoryLabels({
  getLocalizedText, getWorkspace, getLanguage
}) {
  const undoLabelMap = {
    zh: {
      rotation: '旋转', mirror: '镜像', crop: '裁剪', filmType: '胶片类型',
      curveEdit: '曲线编辑', curvePointDelete: '删除曲线点', curvePreset: '曲线预设',
      curveReset: '重置曲线', dustBrushStroke: '除尘笔刷', dustToggle: '除尘开关',
      filmBase: '色罩基准', whiteBalance: '白平衡', autoDetectBase: '自动检测色罩',
      filmEdgeApply: '应用片边识别', filmEdgeBase: '片边片基', rollAnalysis: '整卷分析',
      testStrip: '试条', dodgeBurn: '加减光', enlarger: '放大机', flatField: '平场校正', labMatch: '匹配店扫', coreCyan: '青 / 红', corePaper: '相纸', corePaperToning: '调色', corePaperToningStrength: '调色强度',
      expiredEnabled: '过期卷矫正开关', expiredReset: '过期卷：恢复自动值', expiredAnalyze: '过期卷：重新分析',
      expiredLevels: '过期卷：去雾与范围', expiredNeutralize: '过期卷：中和偏色', expiredCrossover: '过期卷：交叉偏色',
      expiredBrightness: '过期卷：亮度补偿', expiredContrast: '过期卷：对比恢复',
      expiredUnevenFog: '过期卷：不均匀雾化', expiredLocalContrast: '过期卷：局部对比',
      coreExposure: '曝光', coreContrast: '对比度', coreHighlights: '高光',
      coreShadows: '阴影', coreWhites: '白色', coreBlacks: '黑色',
      coreBrightness: '亮度', coreTemperature: '色温', coreTint: '色调',
      coreSaturation: '饱和度', coreGlow: '辉光', coreFade: '褪色', focusRecovery: '对焦修复', drcAmount: '动态范围压缩', drcDetail: '细节保留', drcShadows: '暗部恢复', drcHighlights: '高光压缩', drcLocalContrast: '局部反差', drcSaturation: '饱和度保护', drcAuto: '动态范围压缩：自动',
      coreWbMode: '白平衡模式', coreFilmPreset: '胶片预设',
      coreColorModel: '色彩模型', coreEnhancedProfile: '增强曲线',
      coreProfileStrength: '曲线强度', corePreSaturation: '预饱和度',
      coreBorderBuffer: '边框缓冲', coreBorderBufferBorderValue: '边框阈值',
      coreCurvePrecision: '曲线精度', coreUseWebGL: 'WebGL渲染',
      exposure: '曝光微调', contrast: '对比度微调', highlights: '高光微调',
      shadows: '阴影微调', temperature: '色温微调', tint: '色调微调',
      vibrance: '自然饱和度', saturation: '饱和度微调',
      cyan: '青色', magenta: '品红', yellow: '黄色',
      dustStrength: '除尘灵敏度', dustMaxSize: '最大颗粒尺寸', dustBrushSize: '笔刷大小',
      consoleReset: '校正台重置',
    },
    en: {
      rotation: 'Rotation', mirror: 'Mirror', crop: 'Crop', filmType: 'Film Type',
      curveEdit: 'Curve Edit', curvePointDelete: 'Delete Curve Point', curvePreset: 'Curve Preset',
      curveReset: 'Reset Curves', dustBrushStroke: 'Dust Brush', dustToggle: 'Dust Toggle',
      filmBase: 'Film Base', whiteBalance: 'White Balance', autoDetectBase: 'Auto Detect Base',
      filmEdgeApply: 'Apply Detected Film', filmEdgeBase: 'Rebate Film Base', rollAnalysis: 'Roll Analysis',
      testStrip: 'Test Strip', dodgeBurn: 'Dodge and Burn', enlarger: 'Enlarger', flatField: 'Flat Field', labMatch: 'Match Lab Scan', coreCyan: 'Cyan / Red', corePaper: 'Paper', corePaperToning: 'Toning', corePaperToningStrength: 'Toning Strength',
      expiredEnabled: 'Expired-film rescue', expiredReset: 'Expired film: automatic values', expiredAnalyze: 'Expired film: analyse again',
      expiredLevels: 'Expired film: fog and range', expiredNeutralize: 'Expired film: neutralise cast', expiredCrossover: 'Expired film: crossover',
      expiredBrightness: 'Expired film: brightness', expiredContrast: 'Expired film: contrast',
      expiredUnevenFog: 'Expired film: uneven fog', expiredLocalContrast: 'Expired film: local contrast',
      coreExposure: 'Exposure', coreContrast: 'Contrast', coreHighlights: 'Highlights',
      coreShadows: 'Shadows', coreWhites: 'Whites', coreBlacks: 'Blacks',
      coreBrightness: 'Brightness', coreTemperature: 'Temperature', coreTint: 'Tint',
      coreSaturation: 'Saturation', coreGlow: 'Glow', coreFade: 'Fade', focusRecovery: 'Focus recovery', drcAmount: 'Dynamic range compression', drcDetail: 'Detail preservation', drcShadows: 'Shadow recovery', drcHighlights: 'Highlight compression', drcLocalContrast: 'Local contrast', drcSaturation: 'Saturation protection', drcAuto: 'Dynamic range compression: auto',
      coreWbMode: 'WB Mode', coreFilmPreset: 'Film Preset',
      coreColorModel: 'Color Model', coreEnhancedProfile: 'Enhanced Profile',
      coreProfileStrength: 'Profile Strength', corePreSaturation: 'Pre-Saturation',
      coreBorderBuffer: 'Border Buffer', coreBorderBufferBorderValue: 'Border Threshold',
      coreCurvePrecision: 'Curve Precision', coreUseWebGL: 'WebGL',
      exposure: 'Exposure Fine', contrast: 'Contrast Fine', highlights: 'Highlights Fine',
      shadows: 'Shadows Fine', temperature: 'Temperature Fine', tint: 'Tint Fine',
      vibrance: 'Vibrance', saturation: 'Saturation Fine',
      cyan: 'Cyan', magenta: 'Magenta', yellow: 'Yellow',
      dustStrength: 'Dust Sensitivity', dustMaxSize: 'Max Particle Size', dustBrushSize: 'Brush Size',
      consoleReset: 'Console Reset',
    },
    ja: {
      rotation: '回転', mirror: 'ミラー', crop: 'トリミング', filmType: 'フィルムタイプ',
      curveEdit: 'カーブ編集', curvePointDelete: 'カーブポイント削除', curvePreset: 'カーブプリセット',
      curveReset: 'カーブリセット', dustBrushStroke: '除塵ブラシ', dustToggle: '除塵切替',
      filmBase: 'フィルムベース', whiteBalance: 'ホワイトバランス', autoDetectBase: '自動検出',
      filmEdgeApply: 'フィルム縁を適用', filmEdgeBase: '縁のベース', rollAnalysis: 'ロール解析',
      testStrip: 'テストストリップ', dodgeBurn: '覆い焼き・焼き込み', enlarger: '引き伸ばし機', flatField: 'フラットフィールド', labMatch: 'ラボスキャンに合わせる', coreCyan: 'シアン / 赤', corePaper: '印画紙', corePaperToning: '調色', corePaperToningStrength: '調色の強さ',
      expiredEnabled: '期限切れ補正の切替', expiredReset: '期限切れ：自動値に戻す', expiredAnalyze: '期限切れ：再解析',
      expiredLevels: '期限切れ：かぶりと階調範囲', expiredNeutralize: '期限切れ：色かぶりの中和', expiredCrossover: '期限切れ：クロスオーバー',
      expiredBrightness: '期限切れ：明るさ補正', expiredContrast: '期限切れ：コントラスト',
      expiredUnevenFog: '期限切れ：かぶりのむら', expiredLocalContrast: '期限切れ：局所コントラスト',
      coreExposure: '露出', coreContrast: 'コントラスト', coreHighlights: 'ハイライト',
      coreShadows: 'シャドウ', coreWhites: 'ホワイト', coreBlacks: 'ブラック',
      coreBrightness: '明るさ', coreTemperature: '色温度', coreTint: '色合い',
      coreSaturation: '彩度', coreGlow: 'グロー', coreFade: 'フェード', focusRecovery: 'ピント補正', drcAmount: 'ダイナミックレンジ圧縮', drcDetail: 'ディテール保持', drcShadows: 'シャドウ回復', drcHighlights: 'ハイライト圧縮', drcLocalContrast: 'ローカルコントラスト', drcSaturation: '彩度保護', drcAuto: 'ダイナミックレンジ圧縮：自動',
      coreWbMode: 'WBモード', coreFilmPreset: 'フィルムプリセット',
      coreColorModel: 'カラーモデル', coreEnhancedProfile: '強化プロファイル',
      coreProfileStrength: 'プロファイル強度', corePreSaturation: 'プリサチュレーション',
      coreBorderBuffer: 'ボーダーバッファ', coreBorderBufferBorderValue: 'ボーダー閾値',
      coreCurvePrecision: 'カーブ精度', coreUseWebGL: 'WebGL',
      exposure: '露出微調整', contrast: 'コントラスト微調整', highlights: 'ハイライト微調整',
      shadows: 'シャドウ微調整', temperature: '色温度微調整', tint: '色合い微調整',
      vibrance: '自然な彩度', saturation: '彩度微調整',
      cyan: 'シアン', magenta: 'マゼンタ', yellow: 'イエロー',
      dustStrength: '除塵感度', dustMaxSize: '最大粒子サイズ', dustBrushSize: 'ブラシサイズ',
      consoleReset: 'コンソールリセット',
    }
  };

  function getUndoLabel(label) {
    if (label === 'expiredRoll') return getLocalizedText('expiredRollMatch', 'Match the roll');
    if (label === 'rollFilmType') return getLocalizedText('applyFilmTypeToRoll', 'Apply film type to roll');
    const workspace = getWorkspace();
    if (workspace && label === 'colorCorrect') return workspace.text('colorCorrect');
    if (workspace && label === 'rollColorCorrect') return workspace.text('colorCorrectRoll');
    if (workspace && label === 'studioStyle') return workspace.text('look');
    if (workspace && label === 'studioReset') return workspace.text('reset');
    const map = undoLabelMap[getLanguage()] || undoLabelMap.en;
    return map[label] || label;
  }

  return {
    getUndoLabel
  };
}
