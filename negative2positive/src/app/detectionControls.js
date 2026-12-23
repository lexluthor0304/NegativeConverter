// What the automatic crop has to know before it looks: the format of the film and whether it
// was scanned upside down. And the button that runs it on the open photo.
import { AUTO_FRAME_FORMAT_RATIOS } from '../analysis/autoFrameFormats.js';

// A choice of the list is one format, or a family of them.
const FAMILIES = ['135', '120', '135-standard'];

export function createDetectionControls({
  state, getWorkspace, isDesktopBatchExportLocked, updateRollAnalysisUI, updateFlatFieldUI, updateLabMatchUI
}) {
  const button = document.getElementById('autoFrameBtn');
  const format = document.getElementById('autoFrameFormatSelect');
  const upsideDown = document.getElementById('autoFrameRotate180Input');

  function updateAutoFrameButtons() {
    if (!button) return;
    button.disabled = !state.originalImageData || Boolean(state.cropping || document.body.dataset.studioBusy)
      || isDesktopBatchExportLocked();
    format.value = state.autoFrame.formatPreference || 'auto';
    upsideDown.checked = Boolean(state.autoFrame.rotate180Default);
    updateRollAnalysisUI();
    updateFlatFieldUI();
    updateLabMatchUI();
  }
  function choose() {
    const known = FAMILIES.includes(format.value) || Object.hasOwn(AUTO_FRAME_FORMAT_RATIOS, format.value);
    state.autoFrame.formatPreference = known ? format.value : 'auto';
    state.autoFrame.rotate180Default = upsideDown.checked;
    updateAutoFrameButtons();
    getWorkspace()?.sync();
  }
  for (const input of [format, upsideDown]) input?.addEventListener('change', choose);

  return { updateAutoFrameButtons };
}
