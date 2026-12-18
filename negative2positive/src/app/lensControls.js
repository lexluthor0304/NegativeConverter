import { lensProfileKey, rememberLensHandle } from '../pipeline/lensMaps.js';

export function mountLensControls({
  sanitizeNumeric, state, getLocalizedText, applyTemplate, formatLensLabel, sanitizeLensSelection,
  lensfunRuntime, clampBetween, applyShotMetadata, shotMetadataFor, setLensStatus, markCurrentFileDirty,
  ensureLensfunClient, resolveLensStatusKeyForSource, sanitizeLensRuntimeError
}) {
  function guessFocalFromLensProfile(lens) {
    if (!lens || typeof lens !== 'object') return 50;
    const minFocal = sanitizeNumeric(lens.minFocal, NaN, 0, 10_000);
    const maxFocal = sanitizeNumeric(lens.maxFocal, NaN, 0, 10_000);
    if (Number.isFinite(minFocal) && Number.isFinite(maxFocal) && maxFocal >= minFocal && maxFocal > 0) {
      if (minFocal > 0 && maxFocal > 0) return (minFocal + maxFocal) / 2;
    }
    if (Number.isFinite(minFocal) && minFocal > 0) return minFocal;
    if (Number.isFinite(maxFocal) && maxFocal > 0) return maxFocal;
    return 50;
  }

  function syncLensStepInputState() {
    const stepModeSelect = document.getElementById('lensStepModeSelect');
    const stepInput = document.getElementById('lensStepInput');
    if (!stepModeSelect || !stepInput) return;
    const manual = stepModeSelect.value === 'manual';
    stepInput.disabled = !manual;
  }

  function renderLensSearchResults() {
    const select = document.getElementById('lensResultSelect');
    if (!select) return;
    const results = Array.isArray(state.lensCorrection.searchResults)
      ? state.lensCorrection.searchResults
      : [];
    // The selected profile's entry, by its identity without the camera (#278).
    const entryKey = lens => lensProfileKey(lens ? { ...lens, camera: null } : null);
    const selectedKey = entryKey(state.lensCorrection.selectedLens);

    select.innerHTML = '';
    if (!results.length) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = getLocalizedText('lensNoResult', 'No profiles loaded yet');
      select.appendChild(opt);
      select.disabled = true;
      return;
    }

    results.forEach((lens, idx) => {
      const option = document.createElement('option');
      option.value = String(idx);
      const maker = String(lens.maker || '').trim();
      const model = String(lens.model || '').trim();
      const lensLabel = `${maker} ${model}`.trim() || '-';
      const score = Number.isFinite(lens.score) ? Number(lens.score).toFixed(3) : '0.000';
      const minFocal = Number.isFinite(lens.minFocal) ? Number(lens.minFocal).toFixed(1) : '-';
      const maxFocal = Number.isFinite(lens.maxFocal) ? Number(lens.maxFocal).toFixed(1) : '-';
      const scoreLabel = getLocalizedText('lensScoreLabel', 'score');
      const template = getLocalizedText(
        'lensResultItemTemplate',
        '{lens} | {scoreLabel} {score} | {minFocal}-{maxFocal}mm'
      );
      option.textContent = applyTemplate(template, {
        lens: lensLabel,
        scoreLabel,
        score,
        minFocal,
        maxFocal
      }).trim();
      if (selectedKey && entryKey(lens) === selectedKey) {
        option.selected = true;
      }
      select.appendChild(option);
    });
    select.disabled = false;
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  }

  function updateLensCorrectionUI() {
    const panel = document.getElementById('lensCorrectionPanel');
    if (!panel) return;

    const enableInput = document.getElementById('lensEnableInput');
    const lensModelInput = document.getElementById('lensLensModelInput');
    const lensMakerInput = document.getElementById('lensLensMakerInput');
    const cameraModelInput = document.getElementById('lensCameraModelInput');
    const cameraMakerInput = document.getElementById('lensCameraMakerInput');
    const focalInput = document.getElementById('lensFocalInput');
    const cropInput = document.getElementById('lensCropInput');
    const apertureInput = document.getElementById('lensApertureInput');
    const distanceInput = document.getElementById('lensDistanceInput');
    const stepModeSelect = document.getElementById('lensStepModeSelect');
    const stepInput = document.getElementById('lensStepInput');
    const useSelectedBtn = document.getElementById('lensUseSelectedBtn');
    const statusBox = document.getElementById('lensStatusBox');
    const selectedText = document.getElementById('lensSelectedText');

    enableInput.checked = Boolean(state.lensCorrection.enabled);
    lensModelInput.value = state.lensCorrection.search.lensModel || '';
    lensMakerInput.value = state.lensCorrection.search.lensMaker || '';
    cameraModelInput.value = state.lensCorrection.search.cameraModel || '';
    cameraMakerInput.value = state.lensCorrection.search.cameraMaker || '';

    focalInput.value = String(Number(state.lensCorrection.params.focal).toFixed(2)).replace(/\.00$/, '');
    cropInput.value = String(Number(state.lensCorrection.params.crop).toFixed(3)).replace(/\.?0+$/, '');
    apertureInput.value = String(Number(state.lensCorrection.params.aperture).toFixed(2)).replace(/\.00$/, '');
    distanceInput.value = String(Number(state.lensCorrection.params.distance).toFixed(2)).replace(/\.00$/, '');
    stepModeSelect.value = state.lensCorrection.params.stepMode === 'manual' ? 'manual' : 'auto';
    stepInput.value = String(Math.round(state.lensCorrection.params.step || 2));
    syncLensStepInputState();

    renderLensSearchResults();
    const hasResults = Array.isArray(state.lensCorrection.searchResults) && state.lensCorrection.searchResults.length > 0;
    useSelectedBtn.disabled = !hasResults;

    const selectedLens = state.lensCorrection.selectedLens;
    const statusKey = state.lensCorrection.statusKey || 'lensStatusIdle';
    panel.classList.toggle(
      'is-open',
      Boolean(state.lensCorrection.enabled || selectedLens || hasResults || statusKey !== 'lensStatusIdle')
    );

    if (selectedLens) {
      selectedText.textContent = applyTemplate(
        getLocalizedText('lensSelectedPrefix', 'Selected profile: {lens}'),
        { lens: formatLensLabel(selectedLens) }
      );
    } else {
      selectedText.textContent = getLocalizedText('lensSelectedNone', 'Selected profile: none');
    }

    const template = getLocalizedText(statusKey, getLocalizedText('lensStatusIdle', 'Lens correction is optional.'));
    statusBox.textContent = applyTemplate(template, state.lensCorrection.statusVars || {});
    statusBox.classList.remove('error', 'ready');
    if (statusKey === 'lensStatusInitFailed' || statusKey === 'lensStatusApplyFailed') {
      statusBox.classList.add('error');
    } else if (statusKey === 'lensStatusReadyCdn' || statusKey === 'lensStatusReadyLocal' || statusKey === 'lensStatusApplied') {
      statusBox.classList.add('ready');
    }
  }

  function readLensSearchInputsFromUI() {
    const lensModelInput = document.getElementById('lensLensModelInput');
    const lensMakerInput = document.getElementById('lensLensMakerInput');
    const cameraModelInput = document.getElementById('lensCameraModelInput');
    const cameraMakerInput = document.getElementById('lensCameraMakerInput');
    state.lensCorrection.search = {
      lensModel: String(lensModelInput?.value || '').trim(),
      lensMaker: String(lensMakerInput?.value || '').trim(),
      cameraModel: String(cameraModelInput?.value || '').trim(),
      cameraMaker: String(cameraMakerInput?.value || '').trim()
    };
    return state.lensCorrection.search;
  }

  // A profile chosen from the search results sets the lens, not the shot
  // (#278): the photo's focal length and aperture stay what its file's
  // metadata gives or the user typed. Only a focal length neither gave is
  // guessed from the profile (a prime's own). The profile is stored by its
  // identity, with the camera the search was narrowed to; the handle the
  // search returned is the running build's for it.
  function applyLensProfileSelection(lens) {
    const selected = sanitizeLensSelection({ ...lens, camera: state.lensCorrection.searchCamera || null }, null);
    if (!selected) return false;
    if (lensfunRuntime.client) rememberLensHandle(lensfunRuntime.client, selected, Number(lens?.handle));
    state.lensCorrection.selectedLens = selected;
    state.lensCorrection.enabled = true;
    state.lensCorrection.search.lensModel = selected.model || state.lensCorrection.search.lensModel;
    state.lensCorrection.search.lensMaker = selected.maker || state.lensCorrection.search.lensMaker;
    const params = state.lensCorrection.params;
    if (!state.lensCorrection.paramTouched.crop && Number.isFinite(selected.cropFactor) && selected.cropFactor > 0) {
      params.crop = clampBetween(selected.cropFactor, 0.1, 10);
    }
    applyShotMetadata(params, shotMetadataFor(state.loadedFile));
    if (!params.focalSource) {
      params.focal = clampBetween(guessFocalFromLensProfile(selected), 1, 10_000);
    }
    state.lensCorrection.lastError = '';
    setLensStatus('lensStatusSelected', { lens: formatLensLabel(selected) });
    updateLensCorrectionUI();
    markCurrentFileDirty();
    return true;
  }

  async function runLensProfileSearch() {
    const searchBtn = document.getElementById('lensSearchBtn');
    const query = readLensSearchInputsFromUI();
    if (!query.lensModel) {
      setLensStatus('lensStatusNeedModel');
      updateLensCorrectionUI();
      return;
    }

    const previousText = searchBtn.textContent;
    searchBtn.disabled = true;
    setLensStatus('lensStatusLoading');
    updateLensCorrectionUI();

    try {
      const runtime = await ensureLensfunClient();
      state.lensCorrection.source = runtime.source;
      setLensStatus(resolveLensStatusKeyForSource(runtime.source));

      const searchFlags = Number.isFinite(runtime.searchFlags) ? runtime.searchFlags : 2;
      const results = runtime.client.searchLenses({
        lensModel: query.lensModel,
        lensMaker: query.lensMaker || undefined,
        cameraMaker: query.cameraMaker || undefined,
        cameraModel: query.cameraModel || undefined,
        searchFlags
      });

      state.lensCorrection.searchResults = Array.isArray(results) ? results.slice(0, 200) : [];
      // lensfun narrows a search to a camera only by its model.
      state.lensCorrection.searchCamera = query.cameraModel ? { maker: query.cameraMaker, model: query.cameraModel } : null;
      renderLensSearchResults();

      if (!state.lensCorrection.searchResults.length) {
        setLensStatus('lensStatusNoResult');
        updateLensCorrectionUI();
        return;
      }

      setLensStatus('lensStatusSearchCount', {
        count: state.lensCorrection.searchResults.length
      });
      updateLensCorrectionUI();
    } catch (err) {
      const reason = sanitizeLensRuntimeError(err);
      state.lensCorrection.lastError = reason;
      setLensStatus('lensStatusInitFailed', { reason });
      updateLensCorrectionUI();
    } finally {
      searchBtn.disabled = false;
      if (previousText) searchBtn.textContent = previousText;
    }
  }

  document.getElementById('lensEnableInput').addEventListener('change', (e) => {
    state.lensCorrection.enabled = Boolean(e.target.checked);
    if (state.lensCorrection.enabled && !state.lensCorrection.selectedLens) {
      setLensStatus('lensStatusNeedProfile');
    } else if (!state.lensCorrection.enabled) {
      setLensStatus('lensStatusSkipped');
    } else if (state.lensCorrection.selectedLens) {
      // The photo's own focal length and aperture (#278).
      applyShotMetadata(state.lensCorrection.params, shotMetadataFor(state.loadedFile));
      setLensStatus('lensStatusSelected', {
        lens: formatLensLabel(state.lensCorrection.selectedLens)
      });
    }
    updateLensCorrectionUI();
    markCurrentFileDirty();
  });

  document.getElementById('lensSkipBtn').addEventListener('click', () => {
    state.lensCorrection.enabled = false;
    setLensStatus('lensStatusSkipped');
    updateLensCorrectionUI();
    markCurrentFileDirty();
  });

  document.getElementById('lensSearchBtn').addEventListener('click', () => {
    void runLensProfileSearch();
  });

  document.getElementById('lensUseSelectedBtn').addEventListener('click', () => {
    const select = document.getElementById('lensResultSelect');
    const idx = Number(select.value);
    if (!Number.isFinite(idx) || idx < 0 || idx >= state.lensCorrection.searchResults.length) {
      setLensStatus('lensStatusNeedProfile');
      updateLensCorrectionUI();
      return;
    }
    applyLensProfileSelection(state.lensCorrection.searchResults[idx]);
  });

  document.getElementById('lensResultSelect').addEventListener('change', (e) => {
    const idx = Number(e.target.value);
    if (!Number.isFinite(idx) || idx < 0 || idx >= state.lensCorrection.searchResults.length) return;
    const candidate = state.lensCorrection.searchResults[idx];
    setLensStatus('lensStatusSelected', { lens: formatLensLabel(candidate) || `#${candidate.handle}` });
    updateLensCorrectionUI();
  });

  const lensTextInputs = ['lensLensModelInput', 'lensLensMakerInput', 'lensCameraModelInput', 'lensCameraMakerInput'];
  lensTextInputs.forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener('input', () => {
      readLensSearchInputsFromUI();
    });
  });

  function bindLensNumericParamInput(id, key, min, max, decimals = 3) {
    const input = document.getElementById(id);
    if (!input) return;
    const handler = () => {
      const previous = state.lensCorrection.params[key];
      const value = sanitizeNumeric(input.value, previous, min, max);
      const shot = key === 'focal' || key === 'aperture';
      // A focal length or aperture left as the field shows it (rounded) is
      // not typed: the photo's own value stays, unrounded (#278).
      if (shot && value === Number(Number(previous).toFixed(decimals))) return;
      state.lensCorrection.params[key] = value;
      input.value = String(Number(value.toFixed(decimals)));
      if (shot) {
        // The photo's shot, as the user typed it: kept over its file's
        // metadata and profile choices.
        state.lensCorrection.params[`${key}Source`] = 'user';
      } else {
        state.lensCorrection.paramTouched[key] = true;
      }
      markCurrentFileDirty();
    };
    input.addEventListener('change', handler);
    input.addEventListener('blur', handler);
  }

  bindLensNumericParamInput('lensFocalInput', 'focal', 1, 10_000, 2);
  bindLensNumericParamInput('lensCropInput', 'crop', 0.1, 10, 3);
  bindLensNumericParamInput('lensApertureInput', 'aperture', 0.5, 512, 2);
  bindLensNumericParamInput('lensDistanceInput', 'distance', 0.1, 100_000, 2);
  bindLensNumericParamInput('lensStepInput', 'step', 1, 16, 0);

  document.getElementById('lensStepModeSelect').addEventListener('change', (e) => {
    state.lensCorrection.params.stepMode = e.target.value === 'manual' ? 'manual' : 'auto';
    state.lensCorrection.paramTouched.stepMode = true;
    syncLensStepInputState();
    markCurrentFileDirty();
  });

  updateLensCorrectionUI();

  return {
    updateLensCorrectionUI
  };
}
