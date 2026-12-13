const labels = {
  editor: ['进入暗房', 'Open editor', '暗室で開く'],
  measurements: ['测量详情', 'Measurements', '測定結果'],
  clipping: ['高光 / 暗部截断', 'Clipped white / black', '白飛び / 黒つぶれ'],
  sensorGrid: [
    '原图九区细节 · 横线表示纹理不足',
    'Source detail · dash means too little texture',
    '原画像の細部 · 線は模様不足'
  ],
  suggested: [
    '曝光 / 色温 / 色调建议',
    'Suggested exposure / temperature / tint',
    '露出 / 色温度 / 色かぶり補正の提案'
  ],
  level: ['亮度', 'Brightness', '明るさ'],
  emptyFilter: ['这里没有需要复核的照片。', 'No photos to review here.', '確認が必要な写真はありません。'],
  title: ['翻拍工作台', 'Scan station', '複写ワークスペース'],
  mode: ['工作模式', 'Workspace', '作業モード'],
  auto: ['自动冲扫', 'Automatic', '自動現像'],
  pro: ['专业暗房', 'Darkroom', '暗室'],
  live: ['联机质检', 'Live checks', '撮影時の確認'],
  close: ['关闭', 'Close', '閉じる'],
  roll: ['整卷检查', 'Check roll', 'ロール確認'],
  rig: ['设备校准', 'Calibration', '機材補正'],
  lab: ['冲扫风格', 'Lab profiles', 'ラボの色'],
  archive: ['胶卷档案', 'Roll library', 'フィルム台帳'],
  inspect: ['检查选中照片', 'Inspect selection', '選択した写真を確認'],
  scenes: ['应用场景调色', 'Balance scenes', 'シーン別補正'],
  hint: [
    '按同一卷选择照片。联机质检会检查新到的翻拍文件。警告仅供复核，原片会保留。',
    'Select a roll. Live checks inspect incoming camera scans. Warnings are suggestions. All originals stay intact.',
    'ロールごとに選択してください。撮影時は新しい画像を確認します。警告は参考情報で、原本は残ります。'
  ],
  noFiles: ['请先选择照片', 'Select photos first', '写真を選択してください'],
  busy: ['请等待当前操作完成', 'Wait for the current operation', '処理の完了をお待ちください'],
  issues: ['待检查', 'To review', '要確認'],
  photos: ['张', 'photos', '枚'],
  report: ['保存检查报告', 'Save report', 'レポート保存'],
  day: ['日间', 'Daylight', '日中'],
  warm: ['偏暖', 'Warm', '暖色'],
  cool: ['偏冷', 'Cool', '寒色'],
  night: ['暗调', 'Low key', '暗部'],
  mono: ['黑白', 'B&W', '白黒'],
  bright: ['明亮', 'Bright', '明部'],
  unknown: ['未知', 'Unknown', '不明'],
  frame: ['检查画格边界', 'Check framing', '枠を確認'],
  detail: ['检查细节', 'Check fine detail', '細部を確認'],
  corners: ['检查四角', 'Uneven corners', '四隅を確認'],
  tilt: ['检查平行度', 'Check alignment', '平行を確認'],
  curvature: ['检查底片平整度', 'Check film flatness', 'フィルムの反りを確認'],
  channels: ['通道截断', 'Clipped channel', '色飽和'],
  banding: ['疑似条纹', 'Possible banding', '縞の疑い'],
  fixed: ['固定污点', 'Recurring specks', '固定汚れ'],
  duplicate: ['可能重复', 'Possible duplicate', '重複の疑い'],
  gap: ['画格编号跳跃', 'Frame number gap', 'コマ番号の飛び'],
  softRoll: ['细节弱于同卷', 'Softer than peers', '他より不鮮明'],
  unmeasured: ['无法测量', 'Not measured', '測定不可'],
  focus: ['细节', 'Detail', '細部'],
  ok: ['未发现警告', 'No alerts', '警告なし'],
  name: ['名称', 'Name', '名前'],
  save: ['保存到本机', 'Save locally', '端末に保存'],
  apply: ['应用到选中照片', 'Apply to selection', '選択に適用'],
  export: ['导出', 'Export', '書き出し'],
  open: ['打开', 'Open', '開く'],
  saved: ['已保存', 'Saved', '保存済み'],
  applied: ['已应用', 'Applied', '適用済み'],
  none: ['暂无记录', 'Nothing saved yet', '記録なし'],
  rigHint: [
    '保持相机、镜头、片夹和曝光不变，选择一张空灯板照片。保存平场、光源和曝光基准。',
    'Choose a blank backlight capture made with the same camera, lens, holder and exposure. Save flat field, colour and exposure references.',
    '同じカメラ、レンズ、ホルダー、露出で撮った光源のみの画像を選択し、周辺光量、色、露出の基準を保存します。'
  ],
  equipment: [
    '相机 / 镜头 / 光圈 / 灯板 / 片夹',
    'Camera / lens / aperture / light / holder',
    'カメラ / レンズ / 絞り / 光源 / ホルダー'
  ],
  blank: [
    '请选择明亮、均匀且未过曝的空灯板照片',
    'Choose a bright, even, unclipped backlight frame',
    '白飛びのない均一で明るい光源写真を選択してください'
  ],
  pairs: [
    '需要至少三对不同画面的匹配照片',
    'At least three distinct aligned pairs required',
    '異なる画像を最低3組合わせてください'
  ],
  validation: [
    '留出样片上误差未降低，未保存',
    'No improvement on the held-out scan. Profile not saved.',
    '検証画像で誤差が減らなかったため保存していません'
  ],
  labHint: [
    '选中至少三张翻拍原片，再选对应的冲扫 JPEG。自动配对，最后一对只验证，不参与拟合。',
    'Select at least three camera scans and their lab JPEGs. The last aligned pair is reserved for validation.',
    '複写した写真を3枚以上選び、対応するラボのJPEGを指定します。最後の組は検証専用です。'
  ],
  archiveHint: [
    '保存本地工程和收纳位置。重新打开时仍需导入原片。',
    'Save the project and storage location locally. Import the originals again to reopen.',
    'プロジェクトと保管場所を端末に保存します。再開時は原本を読み込んでください。'
  ],
  location: ['底片收纳位置', 'Storage location', '保管場所'],
  search: [
    '按胶卷、日期、机身或镜头搜索',
    'Search roll, date, camera or lens',
    'ロール、日付、カメラ、レンズを検索'
  ],
  remove: ['移出档案', 'Remove entry', '登録解除'],
  confirm: [
    '移除本地记录？原片不会删除。',
    'Remove the local entry? Originals will stay.',
    '登録を解除しますか？原本は残ります。'
  ],
  rate: ['评分', 'Rating', '評価'],
  undo: ['撤销本次应用', 'Undo application', '適用を取り消す'],
  noChange: [
    '没有符合条件的照片。按相似色调分组，每组至少三张不同照片。',
    'No eligible changes. Each scene needs three distinct photos.',
    '変更なし。同じ色調の異なる写真が3枚以上必要です。'
  ],
  changed: [
    '照片或编辑已变化，请重新检查',
    'Selection or edits changed. Inspect again.',
    '写真または編集が変わりました。再確認してください'
  ],
  failed: ['未完成', 'Could not complete', '失敗'],
  filter: ['只看待检查', 'Show warnings only', '警告のみ'],
  falloff: ['角落衰减', 'Corner falloff', '周辺減光'],
  missingName: ['请输入名称', 'Enter a name', '名前を入力してください'],
  light: ['空灯板', 'Blank backlight', '光源画像'],
  references: ['参考照片', 'Reference scans', '参照写真'],
  cancel: ['取消', 'Cancel', 'キャンセル']
};
export const label = (lang, key) => labels[key]?.[lang === 'zh' ? 0 : lang === 'ja' ? 2 : 1] || key;
