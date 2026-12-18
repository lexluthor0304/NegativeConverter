// The menu edits the session's defaults. A running export owns a separate
// snapshot, so changing a control cannot silently recolour part of a batch.
export function exportSummary({ exportFormat, exportBitDepth, exportColorSpace, jpegQuality }) {
  if (exportFormat === 'dng') return 'DNG · 16-bit';
  if (exportFormat === 'jpeg') return 'JPEG · ' + jpegQuality + '%';
  const format = exportFormat === 'tiff' ? 'TIFF' : 'PNG';
  if (exportBitDepth !== 16) return format + ' · 8-bit';
  const space = exportColorSpace === 'display-p3' ? 'P3' : exportColorSpace === 'adobe-rgb' ? 'Adobe RGB' : 'sRGB';
  return format + ' · 16-bit · ' + space;
}

export function mountExportControls({
  state, safeStorageGet, safeStorageSet, isTauriRuntime, getLocalizedText, sync
}) {
  const byId = id => document.getElementById(id);
  const hdr = byId('exportHdrGainMap');
  const profile = byId('exportColorSpace');
  const quality = byId('exportQualitySlider');
  const formats = document.querySelectorAll('.format-btn');
  const depths = document.querySelectorAll('.bitdepth-btn');

  function updateDesktopExportMenuUI() {
    const zip = byId('exportZipBtn');
    const all = byId('exportAllBtn');
    const desktop = isTauriRuntime();
    zip.style.display = desktop ? 'none' : '';
    const key = desktop ? 'exportIndividualDesktop' : 'exportIndividual';
    all.textContent = getLocalizedText(key, all.textContent);
    all.dataset.i18n = key;
  }

  function select(button, active) {
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }

  function updateExportUI() {
    updateDesktopExportMenuUI();
    const format = state.exportFormat;
    const jpeg = format === 'jpeg';
    const dng = format === 'dng';
    // Remember the user's preferred lossless depth while showing JPEG's
    // mandatory 8 bits and DNG's mandatory 16 bits.
    const depth = jpeg ? 8 : dng ? 16 : state.exportBitDepth;
    byId('exportHdrGainMapSection').hidden = !jpeg;
    byId('exportBitDepthSection').hidden = dng;
    byId('exportColorSpaceSection').hidden = dng || depth !== 16;
    byId('exportDngNote').classList.toggle('show', dng);
    byId('exportQualitySection').classList.toggle('show', jpeg);
    byId('exportBitDepthNote').classList.toggle('show', jpeg);
    profile.value = state.exportColorSpace;
    formats.forEach(btn => select(btn, btn.dataset.format === format));
    depths.forEach(btn => {
      const value = Number(btn.dataset.bitdepth);
      btn.disabled = jpeg && value === 16;
      btn.classList.toggle('disabled', btn.disabled);
      select(btn, value === depth);
    });
    sync();
  }

  hdr.checked = safeStorageGet('nc_hdr_gain_map_v1') !== 'off';
  hdr.addEventListener('change', () => safeStorageSet('nc_hdr_gain_map_v1', hdr.checked ? 'on' : 'off'));
  formats.forEach(btn => btn.addEventListener('click', () => {
    state.exportFormat = btn.dataset.format;
    updateExportUI();
  }));
  depths.forEach(btn => btn.addEventListener('click', () => {
    if (state.exportFormat === 'jpeg' || state.exportFormat === 'dng') return;
    state.exportBitDepth = Number(btn.dataset.bitdepth) === 16 ? 16 : 8;
    updateExportUI();
  }));
  profile.addEventListener('change', () => {
    state.exportColorSpace = profile.value;
    sync();
  });
  quality.addEventListener('input', () => {
    state.jpegQuality = Number(quality.value);
    byId('exportQualityValue').textContent = state.jpegQuality + '%';
    sync();
  });
  return updateExportUI;
}
