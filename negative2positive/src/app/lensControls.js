import { guessFocalFromLensProfile } from './recipeValues.js';
import { interpolateText } from './textUtils.js';
import { lensProfileKey, rememberLensHandle } from '../pipeline/lensMaps.js';

/**
 * Switch it on and it corrects for the lens the photo names (a camera writes that into its RAW files).
 * Where there is none: name the lens and press Enter. The best match is used at once.
 */
export function mountLensControls({
  sanitizeNumeric, state, getLocalizedText, formatLensLabel, sanitizeLensSelection,
  lensfunRuntime, clampBetween, applyShotMetadata, shotMetadataFor, setLensStatus, markCurrentFileDirty,
  ensureLensfunClient, sanitizeLensRuntimeError, pushUndo, convertAgain
}) {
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

    // One lens to choose from is no choice.
    select.hidden = results.length < 2;
    select.replaceChildren(...results.map((lens, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = `${String(lens.maker || '').trim()} ${String(lens.model || '').trim()}`.trim() || '-';
      option.selected = Boolean(selectedKey) && entryKey(lens) === selectedKey;
      return option;
    }));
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
    const statusBox = document.getElementById('lensStatusBox');

    enableInput.checked = Boolean(state.lensCorrection.enabled);
    document.getElementById('lensBody').hidden = !state.lensCorrection.enabled;
    if (document.activeElement !== lensModelInput) lensModelInput.value = state.lensCorrection.search.lensModel || '';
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
    const key = state.lensCorrection.statusKey;
    const lens = state.lensCorrection.selectedLens ? formatLensLabel(state.lensCorrection.selectedLens) : '';
    statusBox.textContent = interpolateText(getLocalizedText(key, 'Name the lens and press Enter.'),
      { lens, ...state.lensCorrection.statusVars });
    statusBox.classList.toggle('error', key === 'lensStatusInitFailed' || key === 'lensStatusApplyFailed');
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
  function applyLensProfileSelection(lens, { recorded = false } = {}) {
    const selected = sanitizeLensSelection({ ...lens, camera: state.lensCorrection.searchCamera || null }, null);
    if (!selected) return false;
    if (!recorded) pushUndo('lens');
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
    convertAgain();
    return true;
  }

  // `recorded`: what is undone was recorded by the switch that started the search.
  async function runLensProfileSearch({ recorded = false } = {}) {
    const searchBtn = document.getElementById('lensSearchBtn');
    const query = readLensSearchInputsFromUI(), photo = state.loadedFile;
    if (!query.lensModel) {
      setLensStatus('lensStatusNeedProfile');
      document.getElementById('lensLensModelInput').focus();
      return;
    }
    if (searchBtn.disabled) return;

    searchBtn.disabled = true;
    setLensStatus('lensStatusLoading');
    updateLensCorrectionUI();

    try {
      const runtime = await ensureLensfunClient();
      if (photo !== state.loadedFile) return;
      state.lensCorrection.source = runtime.source;

      const searchFlags = Number.isFinite(runtime.searchFlags) ? runtime.searchFlags : 2;
      const search = ({ lensModel, lensMaker, cameraMaker, cameraModel }) => {
        const found = runtime.client.searchLenses({
          lensModel, lensMaker: lensMaker || undefined, cameraMaker: cameraMaker || undefined, cameraModel: cameraModel || undefined, searchFlags
        });
        return Array.isArray(found) ? found.slice(0, 200) : [];
      };
      state.lensCorrection.searchResults = search(query);
      // lensfun narrows a search to a camera only by its model.
      state.lensCorrection.searchCamera = query.cameraModel ? { maker: query.cameraMaker, model: query.cameraModel } : null;
      // A lens on an adapter is not made for the camera's mount, and is the same lens on it.
      if (!state.lensCorrection.searchResults.length && query.cameraModel) {
        state.lensCorrection.searchResults = search({ ...query, cameraMaker: '', cameraModel: '' });
        state.lensCorrection.searchCamera = null;
      }
      if (!state.lensCorrection.searchResults.length) setLensStatus('lensStatusNoResult');
      else applyLensProfileSelection(state.lensCorrection.searchResults[0], { recorded });
    } catch (err) {
      if (photo !== state.loadedFile) return;
      const reason = sanitizeLensRuntimeError(err);
      state.lensCorrection.lastError = reason;
      setLensStatus('lensStatusInitFailed', { reason });
      updateLensCorrectionUI();
    } finally {
      searchBtn.disabled = false;
    }
  }

  document.getElementById('lensEnableInput').addEventListener('change', (e) => {
    pushUndo('lens');
    state.lensCorrection.enabled = Boolean(e.target.checked);
    const chosen = state.lensCorrection.selectedLens;
    if (state.lensCorrection.enabled && chosen) {
      // The photo's own focal length and aperture (#278).
      applyShotMetadata(state.lensCorrection.params, shotMetadataFor(state.loadedFile));
      setLensStatus('lensStatusSelected', { lens: formatLensLabel(chosen) });
    } else {
      setLensStatus('lensStatusNeedProfile');
      if (state.lensCorrection.enabled) {
        if (state.lensCorrection.search.lensModel) void runLensProfileSearch({ recorded: true });
        else document.getElementById('lensLensModelInput').focus();
      }
    }
    markCurrentFileDirty();
    if (chosen) convertAgain();
  });

  document.getElementById('lensSearchBtn').addEventListener('click', () => {
    void runLensProfileSearch();
  });
  document.getElementById('lensLensModelInput').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    void runLensProfileSearch();
  });
  document.getElementById('lensResultSelect').addEventListener('change', (e) => {
    const candidate = state.lensCorrection.searchResults[Number(e.target.value)];
    if (candidate) applyLensProfileSelection(candidate);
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
      if (value === previous || (shot && value === Number(Number(previous).toFixed(decimals)))) return;
      pushUndo('lens');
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
      if (state.lensCorrection.enabled && state.lensCorrection.selectedLens) convertAgain();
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
    pushUndo('lens');
    state.lensCorrection.params.stepMode = e.target.value === 'manual' ? 'manual' : 'auto';
    state.lensCorrection.paramTouched.stepMode = true;
    syncLensStepInputState();
    markCurrentFileDirty();
    if (state.lensCorrection.enabled && state.lensCorrection.selectedLens) convertAgain();
  });

  updateLensCorrectionUI();

  return {
    updateLensCorrectionUI
  };
}
