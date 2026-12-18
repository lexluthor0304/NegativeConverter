import { showToast } from '../ui/toast.js';
import { alignmentMessage, alignAndWarp } from '../analysis/openCvAnalysisTasks.js';
import { alignmentSide, sampleAlignmentGray } from '../pipeline/imageAlignment.js';
import { collectPairs, fitLook, sanitizeLookForSettings } from './labMatch.js';
import { downsampleImageDataForMaxDim } from '../runtime/imageDataOps.js';

export function mountLabMatchControls({
  state, getLocalizedText, getInterpolatedText, applyAdjustmentsToBuffer, runOpenCvTask, appAlert,
  settleMeasurementInputs, pushUndo, markCurrentFileDirty, schedulePreviewUpdate, scheduleFullUpdate,
  updateFileListUI
}) {
  // ===========================================
  // Match a lab scan: align the lab's JPEG and fit a colour look
  // ===========================================
  let labMatchReferenceFile = null;
  let labMatchRunning = false;

  function updateLabMatchUI() {
    const status = document.getElementById('labMatchStatus');
    const runBtn = document.getElementById('labMatchRunBtn');
    const applyBtn = document.getElementById('labMatchApplySelectedBtn');
    const clearBtn = document.getElementById('labMatchClearBtn');
    if (!status || !runBtn || !applyBtn || !clearBtn) return;
    const look = state.look;
    if (labMatchRunning) {
      status.textContent = getLocalizedText('labMatchRunning', 'Aligning and fitting…');
    } else if (look && look.source) {
      const key = look.method === 'aligned-affine' ? 'labMatchStatusAligned' : 'labMatchStatusHistogram';
      status.textContent = getInterpolatedText(key, {
        name: look.source,
        inliers: String(look.inliers || 0),
        before: look.deltaBefore === null ? '?' : String(look.deltaBefore),
        after: look.deltaAfter === null ? '?' : String(look.deltaAfter)
      }, `From ${look.source}`);
    } else if (labMatchReferenceFile) {
      status.textContent = getInterpolatedText('labMatchStatusPicked', { name: labMatchReferenceFile.name }, `${labMatchReferenceFile.name} chosen; press Match.`);
    } else {
      status.textContent = getLocalizedText('labMatchStatusNone', 'No lab scan matched yet.');
    }
    const ready = state.currentStep >= 3 && Boolean(state.processedImageData) && !document.body.dataset.studioBusy;
    runBtn.disabled = !labMatchReferenceFile || !ready || labMatchRunning;
    applyBtn.disabled = !look || labMatchRunning;
    clearBtn.disabled = !look || labMatchRunning;
  }

  async function decodeReferenceImage(file, maxSide) {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const surface = document.createElement('canvas');
      surface.width = width;
      surface.height = height;
      const ctx = surface.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height);
    } finally {
      bitmap.close?.();
    }
  }

  // Our current rendering without the look, at analysis size.
  function renderCurrentForMatching(maxSide) {
    const positive = state.processedImageData;
    if (!positive) return null;
    const small = downsampleImageDataForMaxDim(positive, maxSide);
    const output = new ImageData(small.width, small.height);
    applyAdjustmentsToBuffer(small, { ...state, look: null }, output, 'preview');
    return output;
  }

  function resizeImageDataNearest(imageData, width, height) {
    const out = new ImageData(width, height);
    for (let y = 0; y < height; y++) {
      const sy = Math.min(imageData.height - 1, Math.floor((y / height) * imageData.height));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(imageData.width - 1, Math.floor((x / width) * imageData.width));
        const si = (sy * imageData.width + sx) * 4; const di = (y * width + x) * 4;
        out.data[di] = imageData.data[si]; out.data[di + 1] = imageData.data[si + 1]; out.data[di + 2] = imageData.data[si + 2]; out.data[di + 3] = imageData.data[si + 3];
      }
    }
    return out;
  }

  async function alignLabPair(ours, reference) {
    const side = alignmentSide(ours, reference, 1000);
    return runOpenCvTask('estimate-alignment', {
      build: () => ({
        reference: sampleAlignmentGray(ours, side),
        moving: sampleAlignmentGray(reference, side),
        warp: { image: reference, width: ours.width, height: ours.height }
      }),
      toMessage: input => alignmentMessage(input.reference, input.moving, { warp: input.warp }),
      fromWorker: reply => ({
        ...reply,
        warped: reply.warped ? new ImageData(reply.warped.data, reply.warped.width, reply.warped.height) : null
      }),
      onMainThread: alignAndWarp
    });
  }

  async function runLabMatch() {
    if (labMatchRunning || !labMatchReferenceFile) return;
    if (state.currentStep < 3 || !state.processedImageData) {
      void appAlert(getLocalizedText('labMatchNeedPhoto', 'Convert a photo first.'));
      return;
    }
    labMatchRunning = true;
    updateLabMatchUI();
    try {
      // The look is fitted to this rendering, white balance included:
      // after a pending crop-area hit, which sets it (R1-071).
      let ours = null;
      if (!(await settleMeasurementInputs(() => { ours = renderCurrentForMatching(1000); })) || !ours) return;
      let reference;
      try {
        reference = await decodeReferenceImage(labMatchReferenceFile, 1600);
      } catch (error) {
        console.warn('Lab match reference decode failed:', error);
        void appAlert(getLocalizedText('labMatchFailed', 'The reference image could not be read.'));
        return;
      }
      // ORB matching, RANSAC and the warp run in the auto-frame worker on
      // two grey samples and a copy of the reference (#245).
      let alignment = null; let warped = null;
      try {
        const result = await alignLabPair(ours, reference);
        if (result.error) console.warn('Lab match alignment failed:', result.error);
        alignment = result.alignment;
        warped = result.warped;
      } catch (error) {
        if (!/OpenCV is not available/.test(String(error?.message))) throw error;
      }
      let pairs; let aligned = false;
      if (alignment) {
        pairs = collectPairs(ours, warped, { step: 2 });
        aligned = pairs.count >= 400;
      }
      if (!aligned) {
        pairs = collectPairs(ours, resizeImageDataNearest(reference, ours.width, ours.height), { step: 2, skipClipped: true });
      }
      const fit = fitLook(pairs, { aligned });
      if (!fit) {
        void appAlert(getLocalizedText('labMatchFailed', 'The reference image could not be read.'));
        return;
      }
      pushUndo('labMatch');
      state.look = sanitizeLookForSettings({
        ...fit.look,
        source: labMatchReferenceFile.name,
        method: fit.method,
        inliers: aligned ? alignment.inliers : 0,
        deltaBefore: fit.deltaBefore,
        deltaAfter: fit.deltaAfter
      });
      markCurrentFileDirty();
      schedulePreviewUpdate();
      scheduleFullUpdate();
    } finally {
      labMatchRunning = false;
      updateLabMatchUI();
    }
  }

  function applyLookToSelected() {
    if (!state.look) return;
    const targets = state.fileQueue.filter((item) => item.selected && item.file !== state.loadedFile);
    for (const item of targets) {
      const look = structuredClone(state.look);
      if (item.settings) item.settings = { ...item.settings, look };
      else item.studioColors = { ...(item.studioColors || {}), look };
      item.isDirty = false;
      item.status = 'pending';
    }
    updateFileListUI();
    showToast(getInterpolatedText('labMatchApplied', { count: String(targets.length) }, `Look applied to ${targets.length} photo(s)`));
  }

  function clearLook() {
    if (!state.look) return;
    pushUndo('labMatch');
    state.look = null;
    markCurrentFileDirty();
    updateLabMatchUI();
    showToast(getLocalizedText('labMatchCleared', 'Look cleared.'));
    schedulePreviewUpdate();
    scheduleFullUpdate();
  }

  document.getElementById('labMatchInput')?.addEventListener('change', (event) => {
    labMatchReferenceFile = event.target.files && event.target.files[0] ? event.target.files[0] : null;
    updateLabMatchUI();
  });
  document.getElementById('labMatchRunBtn')?.addEventListener('click', () => { void runLabMatch(); });
  document.getElementById('labMatchApplySelectedBtn')?.addEventListener('click', applyLookToSelected);
  document.getElementById('labMatchClearBtn')?.addEventListener('click', clearLook);

  return {
    updateLabMatchUI, decodeReferenceImage, alignLabPair
  };
}
