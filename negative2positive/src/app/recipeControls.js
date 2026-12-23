import { applyInterpretationPatch, isMonochromePositive, MANUAL_FILM_TYPE, sanitizeFilmTypeOverride } from './filmTypeOverride.js';
import { showToast } from '../ui/toast.js';
import { encodeRecipe, decodeRecipe, recipeDiff, describeRecipeChange, RECIPE_KEYS } from './recipes.js';

export function mountRecipeControls({
  state, hasPendingCropDetection, getLoadGeneration, settlePendingCropDetection, isCurrentLoad,
  geometryFramePixels, createDefaultSettings, extractCurrentSettings, getLocalizedText,
  getInterpolatedText, getUndoLabel, sanitizeSettings, pushUndo, setFilmTypeButtons, updateFilmModeUI, updateCurveFromPoints, updateSlidersFromState, renderCurve,
  updateEnlargerUI, updateLabMatchUI, updateExpiredRescueUI, markCurrentFileDirty,
  remeasureExpiredAfterRetype, usesSilverCoreConversion, scheduleSilverSourceRefresh,
  schedulePreviewUpdate, othersInScope = () => 0, shareWithOthers = () => {}
}) {
  // ===========================================
  // Shareable recipes: code, QR, paste, scan
  // ===========================================
  let decodedRecipe = null;

  function recipeTags() {
    return { stock: state.rollMetadata.stock, lab: state.rollMetadata.lab, note: document.getElementById('recipeNote')?.value || '' };
  }

  // The film type always travels; every other key only when it differs
  // from this photo's automatic defaults, which keeps the code short.
  // The defaults are measured on the whole working frame; beside a crop
  // that frame is built in the pool for this (#244).
  // A pending crop-area hit first: it sets the white balance the recipe
  // carries (R1-073). Null when the photo left meanwhile.
  async function currentRecipeCode() {
    if (hasPendingCropDetection()) {
      const generation = getLoadGeneration();
      await settlePendingCropDetection();
      if (!isCurrentLoad(generation) || state.currentStep < 3 || !state.processedImageData) return null;
    }
    let defaults = null;
    const frame = state.originalImageData ? await geometryFramePixels() : null;
    if (frame) {
      const { filmType, positiveMode, positiveMonochrome, ...rest } = createDefaultSettings(frame);
      defaults = rest;
    }
    return encodeRecipe(extractCurrentSettings(), recipeTags(), { defaults });
  }

  async function copyRecipe() {
    if (state.currentStep < 3 || !state.processedImageData) {
      showToast(getLocalizedText('recipeNeedPhoto', 'Open a photo first.'));
      return;
    }
    const code = await currentRecipeCode();
    if (!code) return;
    const box = document.getElementById('recipeCode');
    if (box) box.value = code;
    try {
      await navigator.clipboard.writeText(code);
      showToast(getInterpolatedText('recipeCopied', { chars: String(code.length) }, `Recipe copied (${code.length} characters)`));
    } catch {
      showToast(getLocalizedText('recipeShown', 'Recipe code shown below; copy it from the box.'));
    }
    const canvas = document.getElementById('recipeQrCanvas');
    if (canvas && !canvas.hidden) await drawRecipeQr(code);
  }

  // A QR code is requested only when sharing a recipe. Keep its encoder
  // out of the import path and ignore results after the text changes.
  let qrRequest = 0;
  function hideRecipeQr() {
    qrRequest++;
    const canvas = document.getElementById('recipeQrCanvas');
    if (canvas) canvas.hidden = true;
  }

  async function drawRecipeQr(code) {
    const canvas = document.getElementById('recipeQrCanvas');
    if (!canvas || !code) return;
    const request = ++qrRequest;
    try {
      const { default: qrcode } = await import('qrcode-generator');
      if (request !== qrRequest || document.getElementById('recipeCode')?.value.trim() !== code) return;
      paintRecipeQr(canvas, code, qrcode);
    } catch {
      if (request !== qrRequest) return;
      canvas.hidden = true;
      showToast(getLocalizedText('recipeQrError', 'Could not display the QR. Copy the recipe code instead.'), 3500);
    }
  }

  function paintRecipeQr(canvas, code, qrcode) {
    const qr = qrcode(0, 'M');
    qr.addData(code, 'Byte');
    qr.make();
    const modules = qr.getModuleCount();
    const scale = 4;
    const quiet = 4;
    canvas.width = canvas.height = (modules + quiet * 2) * scale;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    for (let row = 0; row < modules; row++) {
      for (let col = 0; col < modules; col++) {
        if (qr.isDark(row, col)) ctx.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
      }
    }
    canvas.hidden = false;
  }

  async function toggleRecipeQr() {
    const canvas = document.getElementById('recipeQrCanvas');
    if (!canvas) return;
    if (!canvas.hidden) { hideRecipeQr(); return; }
    const box = document.getElementById('recipeCode');
    let code = box?.value.trim() || '';
    if (!code && state.currentStep >= 3 && state.processedImageData) {
      code = await currentRecipeCode() || '';
      if (box) box.value = code;
    }
    if (code) await drawRecipeQr(code);
  }

  function readRecipeFromBox() {
    const text = document.getElementById('recipeCode')?.value || '';
    let refusal = '';
    try {
      decodedRecipe = decodeRecipe(text);
    } catch (error) {
      decodedRecipe = null;
      const key = error?.reason === 'version' ? 'recipeNewer' : error?.reason === 'corrupt' ? 'recipeCorrupt' : 'recipeInvalid';
      // Not at the first letters of a code typed by hand.
      if (text.trim().length > 6) refusal = getLocalizedText(key, 'That is not a recipe code.');
    }
    updateRecipeUI(refusal);
  }

  function updateRecipeUI(refusal = '') {
    const list = document.getElementById('recipeDiff');
    const status = document.getElementById('recipeStatus');
    const applyBtn = document.getElementById('recipeApplyBtn');
    const scanBtn = document.getElementById('recipeScanBtn');
    const box = document.getElementById('recipeCode');
    if (!list || !status) return;
    if (box) box.placeholder = getLocalizedText('recipePlaceholder', 'Paste a recipe code here');
    if (scanBtn) scanBtn.hidden = !(typeof BarcodeDetector === 'function' && navigator.mediaDevices?.getUserMedia);
    const ready = state.currentStep >= 3 && Boolean(state.processedImageData);
    if (!decodedRecipe) {
      list.replaceChildren();
      status.textContent = refusal;
      if (applyBtn) applyBtn.hidden = true;
      return;
    }
    const diff = recipeDiff(state, decodedRecipe.settings);
    list.replaceChildren(...diff.map((change) => {
      const li = document.createElement('li');
      li.textContent = describeRecipeChange(change, getUndoLabel);
      return li;
    }));
    const { note, stock, lab } = decodedRecipe.tags;
    status.textContent = [
      diff.length ? getInterpolatedText('recipeStatusRead', { count: String(diff.length) }, `It changes ${diff.length} settings.`)
        : getLocalizedText('recipeStatusSame', 'This photo has these settings already.'),
      ...[stock, lab, note].filter(Boolean),
    ].join('\n');
    // The photos chosen beside this one may not have them.
    if (applyBtn) applyBtn.hidden = !diff.length && !othersInScope();
    if (applyBtn) applyBtn.disabled = !ready;
  }

  // Recipe settings sanitised against the current photo, keyed by recipe key.
  function recipePatch() {
    const next = decodedRecipe?.settings || {};
    const safe = sanitizeSettings({ ...extractCurrentSettings(), ...next }, { fallbackSettings: state });
    const patch = {};
    for (const key of RECIPE_KEYS) if (Object.hasOwn(next, key) && safe[key] !== undefined) patch[key] = structuredClone(safe[key]);
    return patch;
  }

  // What a recipe says stays: no later measurement replaces it. That holds for
  // gains too, even if they were automatic on the photo the recipe is from.
  function saidByRecipe(patch) {
    const said = {};
    for (const key of ['expiredBrightness', 'expiredContrast']) if (Object.hasOwn(patch, key)) said[`${key}UserOverride`] = true;
    if (['wbR', 'wbG', 'wbB'].some(key => Object.hasOwn(patch, key))) {
      Object.assign(said, { wbAutoConfidence: null, wbSemanticApplied: false, grayPointSampled: true });
    }
    return said;
  }

  function applyRecipeSettings(settings, patch) {
    return { ...applyInterpretationPatch(settings, patch), ...(Object.hasOwn(patch, 'filmType') ? MANUAL_FILM_TYPE : null), ...saidByRecipe(patch) };
  }

  // The photos chosen beside this one take the whole recipe, also what this one had already.
  function recipeForOthers({ expiredEnabled, filmType, positiveMode, positiveMonochrome, ...patch }) {
    const changes = { patch: { ...patch, ...saidByRecipe(patch) } };
    if (expiredEnabled !== undefined) changes.corrected = Boolean(expiredEnabled);
    if ([filmType, positiveMode, positiveMonochrome].some(value => value !== undefined)) changes.filmType = sanitizeFilmTypeOverride(state);
    return changes;
  }

  function applyRecipeToCurrent() {
    if (!decodedRecipe || state.currentStep < 3 || !state.processedImageData) return;
    const patch = recipePatch();
    if (!Object.keys(patch).length) return;
    pushUndo('recipe');
    const filmTypeChanged = Object.hasOwn(patch, 'filmType') && patch.filmType !== state.filmType;
    const interpretationChanged = filmTypeChanged || (Object.hasOwn(patch, 'positiveMode') && patch.positiveMode !== state.positiveMode)
      || (Object.hasOwn(patch, 'positiveMonochrome') && Boolean(patch.positiveMonochrome) !== isMonochromePositive(state));
    Object.assign(state, applyRecipeSettings(state, patch));
    if (interpretationChanged) setFilmTypeButtons(state.filmType);
    shareWithOthers(recipeForOthers(patch));
    updateFilmModeUI();
    if (patch.curvePoints) ['r', 'g', 'b'].forEach((ch) => updateCurveFromPoints(ch));
    state.frontierGuideStep2ChoiceTouched = true;
    updateSlidersFromState();
    renderCurve();
    updateEnlargerUI();
    updateLabMatchUI();
    updateExpiredRescueUI();
    markCurrentFileDirty();
    if (interpretationChanged) remeasureExpiredAfterRetype();
    if (filmTypeChanged || usesSilverCoreConversion(state)) scheduleSilverSourceRefresh({ commit: true });
    else schedulePreviewUpdate();
    showToast(getLocalizedText('recipeApplied', 'Recipe applied.'));
    updateRecipeUI();
  }

  // A crop that was just applied may still be looking for its picture, and what it finds sets the
  // balance: the recipe's own comes after it (#245).
  async function applyWhenSettled() {
    if (hasPendingCropDetection()) {
      const generation = getLoadGeneration();
      await settlePendingCropDetection();
      if (!isCurrentLoad(generation)) return;
    }
    applyRecipeToCurrent();
  }

  let recipeImageReading = false;
  async function importRecipeQrImage(file) {
    if (!file || recipeImageReading) return;
    recipeImageReading = true;
    hideRecipeQr();
    decodedRecipe = null;
    const recipeBox = document.getElementById('recipeCode');
    if (recipeBox) recipeBox.value = '';
    updateRecipeUI();
    const button = document.getElementById('recipeUploadBtn');
    if (button) button.disabled = true;
    showToast(getLocalizedText('recipeImageReading', 'Reading QR image…'));
    try {
      const { readRecipeQrImage } = await import('./recipeQrImage.js');
      const code = await readRecipeQrImage(file);
      if (!code) {
        showToast(getLocalizedText('recipeScanNone', 'No recipe QR found.'), 3500);
        return;
      }
      const box = document.getElementById('recipeCode');
      if (box) box.value = code;
      readRecipeFromBox();
    } catch (error) {
      const key = error?.message === 'size' ? 'recipeImageSize' : 'recipeImageError';
      showToast(getLocalizedText(key, 'Could not read this image. Please choose another image.'), 3500);
    } finally {
      recipeImageReading = false;
      if (button) button.disabled = false;
    }
  }

  async function scanRecipeQr() {
    if (typeof BarcodeDetector !== 'function' || !navigator.mediaDevices?.getUserMedia) return;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch (error) {
      console.warn('Recipe scan camera failed:', error);
      showToast(getLocalizedText('loupeNoCamera', 'No camera available.'));
      return;
    }
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    try { await video.play(); } catch {}
    showToast(getLocalizedText('recipeScanning', 'Point the camera at the recipe QR…'), 3000);
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const started = Date.now();
    let found = '';
    while (!found && Date.now() - started < 20000) {
      try {
        const codes = await detector.detect(video);
        found = codes.map((code) => code.rawValue).find((value) => /NC\d+\./.test(value || '')) || '';
      } catch {}
      if (!found) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    for (const track of stream.getTracks()) track.stop();
    if (found) {
      hideRecipeQr();
      const box = document.getElementById('recipeCode');
      if (box) box.value = found;
      readRecipeFromBox();
    } else {
      showToast(getLocalizedText('recipeScanNone', 'No recipe QR found.'));
    }
  }

  document.getElementById('recipeCopyBtn')?.addEventListener('click', () => { void copyRecipe(); });
  document.getElementById('recipeQrBtn')?.addEventListener('click', toggleRecipeQr);
  document.getElementById('recipeUploadBtn')?.addEventListener('click', () => document.getElementById('recipeQrInput')?.click());
  document.getElementById('recipeQrInput')?.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    void importRecipeQrImage(file);
  });
  document.getElementById('recipeScanBtn')?.addEventListener('click', () => { void scanRecipeQr(); });
  document.getElementById('recipeApplyBtn')?.addEventListener('click', applyWhenSettled);
  document.getElementById('recipeCode')?.addEventListener('input', () => { hideRecipeQr(); readRecipeFromBox(); });

  return {
    updateRecipeUI
  };
}
