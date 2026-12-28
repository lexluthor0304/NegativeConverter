import { historyLocales } from './locales/history.js';
// What Undo and Redo call a step. A step made with a control of the page has the control's own
// name; the others, and the controls whose name needs the place they stand in, are named here.
const LABELS = {
  zh: {
    rotation: '旋转', mirror: '镜像', crop: '裁切', autoFrame: '自动裁切', restoreFullFrame: '整张扫描', lens: '镜头校正',
    ringAround: '印相', ringAuto: '回到自动', studioStyle: '风格', studioReset: '重置', resetAllAdjustments: '重置全部调整',
    matchColour: '颜色一致', matchCrop: '同样的裁切', reviewed: '标记为已看过', recipe: '套用配方',
    filmType: '片种', rollFilmType: '整卷的片种', filmEdgeApply: '按片边字设置胶片', coreFilmPreset: '胶片预设',
    filmBase: '去色罩', autoDetectBase: '重新测量色罩', filmEdgeBase: '从片边取色罩', rollAnalysis: '整卷统一',
    whiteBalance: '取灰点', semanticColor: '自动颜色', coreColorModel: '风格', labMatch: '匹配店扫',
    curveEdit: '曲线', curvePointDelete: '删除曲线点', curvePreset: '曲线预设', curveReset: '拉直曲线',
    dustToggle: '除尘', dustBrushStroke: '修改灰尘', dustStrength: '除尘的灵敏度', flatField: '灯光不均匀',
    testStrip: '试条', dodgeBurn: '加减光', enlarger: '放大机滤色', consoleReset: '重置滤色', drcAuto: '亮处和暗处的细节',
    expiredRoll: '过期卷：整卷一致', expiredEnabled: '校正褪色与偏色', expiredReset: '过期卷：恢复自动值', expiredAnalyze: '过期卷：重新分析',
  },
  en: {
    rotation: 'Rotation', mirror: 'Mirror', crop: 'Crop', autoFrame: 'Automatic crop', restoreFullFrame: 'Whole scan', lens: 'Lens correction',
    ringAround: 'Print', ringAuto: 'Back to auto', studioStyle: 'Look', studioReset: 'Reset', resetAllAdjustments: 'Reset all adjustments',
    matchColour: 'Match color', matchCrop: 'Same crop', reviewed: 'Marked as checked', recipe: 'Recipe',
    filmType: 'Film type', rollFilmType: 'Film type of the roll', filmEdgeApply: 'Film from the edge print', coreFilmPreset: 'Film preset',
    filmBase: 'Orange mask', autoDetectBase: 'Mask measured again', filmEdgeBase: 'Mask from the film edge', rollAnalysis: 'Matching the roll',
    whiteBalance: 'Gray point', semanticColor: 'Automatic color', coreColorModel: 'Look', labMatch: 'Match lab scan',
    curveEdit: 'Curve', curvePointDelete: 'Delete curve point', curvePreset: 'Curve preset', curveReset: 'Straighten curves',
    dustToggle: 'Dust removal', dustBrushStroke: 'Dust correction', dustStrength: 'Dust sensitivity', flatField: 'Uneven light',
    testStrip: 'Test strip', dodgeBurn: 'Dodge and burn', enlarger: 'Enlarger filtration', consoleReset: 'Reset filtration', drcAuto: 'Detail in bright and dark areas',
    expiredRoll: 'Expired film: match the roll', expiredEnabled: 'Fading and casts', expiredReset: 'Expired film: automatic values', expiredAnalyze: 'Expired film: analyze again',
  },
  ja: {
    rotation: '回転', mirror: 'ミラー', crop: '切り抜き', autoFrame: '自動切り抜き', restoreFullFrame: 'スキャン全体', lens: 'レンズ補正',
    ringAround: 'プリント', ringAuto: '自動に戻す', studioStyle: 'スタイル', studioReset: 'リセット', resetAllAdjustments: '全調整をリセット',
    matchColour: '色を合わせる', matchCrop: '同じ切り抜き', reviewed: '確認済み', recipe: 'レシピ',
    filmType: 'フィルムの種類', rollFilmType: 'ロールのフィルム種類', filmEdgeApply: '縁の文字からフィルムを設定', coreFilmPreset: 'フィルムプリセット',
    filmBase: 'オレンジマスク', autoDetectBase: 'マスクの再測定', filmEdgeBase: '端からマスクを取得', rollAnalysis: 'ロールの色合わせ',
    whiteBalance: 'グレー点', semanticColor: '自動カラー', coreColorModel: 'スタイル', labMatch: 'ラボスキャンに合わせる',
    curveEdit: 'カーブ', curvePointDelete: 'カーブの点を削除', curvePreset: 'カーブプリセット', curveReset: 'カーブを直線に',
    dustToggle: 'ゴミ取り', dustBrushStroke: 'ゴミの修正', dustStrength: 'ゴミ取りの感度', flatField: '光のむら',
    testStrip: 'テストストリップ', dodgeBurn: '覆い焼き・焼き込み', enlarger: '引伸機フィルター', consoleReset: 'フィルターをリセット', drcAuto: '明部と暗部のディテール',
    expiredRoll: '期限切れ：ロールを合わせる', expiredEnabled: '退色と色かぶりの補正', expiredReset: '期限切れ：自動値に戻す', expiredAnalyze: '期限切れ：再解析',
  },
};
Object.assign(LABELS, historyLocales);
const ALIAS = {
  curveEditAdd: 'curveEdit',
  flatFieldUse: 'flatField', look: 'labMatch', curvePoints: 'curveEdit', positiveMode: 'filmType', positiveMonochrome: 'filmType',
  wbR: 'whiteBalance', wbG: 'whiteBalance', wbB: 'whiteBalance', wbUserOverride: 'whiteBalance',
};

function controlName(id) {
  const control = document.getElementById(id);
  const by = control?.getAttribute('aria-labelledby');
  return ((by ? document.getElementById(by) : control?.labels?.[0])?.textContent || '').trim();
}

export function createHistoryLabels({ getLanguage }) {
  return {
    getUndoLabel(step) {
      const label = ALIAS[step] || step;
      return (LABELS[getLanguage()] || LABELS.en)[label] || controlName(label) || label;
    }
  };
}
