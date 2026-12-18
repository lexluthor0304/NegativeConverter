import { showToast } from '../ui/toast.js';
import { filtrationFromSliders, slidersFromFiltration, stopsFromExposureUnits, exposureUnitsFromStops, contrastForGradeValue, gradeValueForContrast, gradeLabelForValue, TEST_STRIP_AXES, formatAxisValue, testStripValues } from './enlarger.js';
import { paperProfiles, paperIdsForFilmKind } from '../silvercore/engine/PaperProfiles.js';
import { convertFrameWithRouter } from '../pipeline/conversionRouter.js';
import { displayLevelGeometry, resampleDisplayLevel } from '../render/displayPreview.js';

export function mountPrintControls({
  state, safeStorageSet, getEffectiveFilmType, syncSliderFromState, markCurrentFileDirty,
  scheduleCoreReprocess, captureSnapshot, commitUndoSnapshot, settleCoreInput, pushUndo, safeStorageGet,
  getLocalizedText, usesSilverCoreConversion, baseSizeSource, buildRouterSettings,
  applyAdjustmentsToBuffer, getInterpolatedText
}) {
  // ===========================================
  // Enlarger paradigm: dichroic filtration, stops and paper grade as a view
  // of the core sliders (enlarger.js holds the deterministic mapping).
  // ===========================================
  const PARADIGM_STORAGE_KEY = 'nc_paradigm_v1';
  let enlargerSyncing = false;

  function setControlParadigm(paradigm, { persist = true } = {}) {
    state.controlParadigm = paradigm === 'enlarger' ? 'enlarger' : 'digital';
    const enlarger = state.controlParadigm === 'enlarger';
    document.body.classList.toggle('studio-enlarger', enlarger);
    const digitalBtn = document.getElementById('paradigmDigitalBtn');
    const enlargerBtn = document.getElementById('paradigmEnlargerBtn');
    if (digitalBtn) { digitalBtn.classList.toggle('active', !enlarger); digitalBtn.setAttribute('aria-pressed', String(!enlarger)); }
    if (enlargerBtn) { enlargerBtn.classList.toggle('active', enlarger); enlargerBtn.setAttribute('aria-pressed', String(enlarger)); }
    if (persist) safeStorageSet(PARADIGM_STORAGE_KEY, state.controlParadigm);
    updateEnlargerUI();
    populateTestStripAxes();
  }

  function setEnlargerInput(id, value, decimals = 0) {
    const range = document.getElementById(id);
    const number = document.getElementById(`${id}Value`);
    const text = Number(value).toFixed(decimals);
    if (range && range.value !== text) range.value = text;
    if (number && number.tagName === 'INPUT' && number.value !== text) number.value = text;
  }

  function updateEnlargerUI() {
    const controls = document.getElementById('enlargerControls');
    if (!controls) return;
    enlargerSyncing = true;
    try {
      const filters = filtrationFromSliders({ cyan: state.coreCyan, tint: state.coreTint, temperature: state.coreTemperature });
      setEnlargerInput('enlargerCyan', filters.cyan);
      setEnlargerInput('enlargerMagenta', filters.magenta);
      setEnlargerInput('enlargerYellow', filters.yellow);
      setEnlargerInput('enlargerExposure', stopsFromExposureUnits(state.coreExposure), 1);
      const gradeValue = gradeValueForContrast(state.coreContrast);
      const grade = document.getElementById('enlargerGrade');
      const gradeReadout = document.getElementById('enlargerGradeValue');
      if (grade && Number(grade.value) !== gradeValue) grade.value = String(gradeValue);
      if (gradeReadout) gradeReadout.textContent = gradeLabelForValue(gradeValue);
      const gradeControl = document.getElementById('enlargerGradeControl');
      // Multigrade paper has grades; RA-4 colour paper does not.
      if (gradeControl) gradeControl.style.display = getEffectiveFilmType() === 'bw' ? '' : 'none';
    } finally {
      enlargerSyncing = false;
    }
  }

  function applyEnlargerFiltration() {
    const read = (id) => Number(document.getElementById(id)?.value);
    const sliders = slidersFromFiltration({ cyan: read('enlargerCyan'), magenta: read('enlargerMagenta'), yellow: read('enlargerYellow') });
    state.coreCyan = sliders.cyan;
    state.coreTint = sliders.tint;
    state.coreTemperature = sliders.temperature;
    ['coreCyan', 'coreTint', 'coreTemperature'].forEach(syncSliderFromState);
  }

  function bindEnlargerControl(id, apply) {
    const range = document.getElementById(id);
    const number = document.getElementById(`${id}Value`);
    if (!range) return;
    let preDragSnapshot = null;
    const commit = (source) => {
      if (enlargerSyncing) return;
      if (number && number.tagName === 'INPUT') {
        if (source === range) number.value = range.value;
        else range.value = number.value;
      }
      apply();
      markCurrentFileDirty();
      updateEnlargerUI();
      // A drag tick, or a typed value (a commit that settles at once, #239).
      scheduleCoreReprocess({ full: false, commit: source !== range });
    };
    range.addEventListener('pointerdown', () => { preDragSnapshot = captureSnapshot('enlarger'); });
    range.addEventListener('input', () => commit(range));
    range.addEventListener('change', () => {
      if (preDragSnapshot) { commitUndoSnapshot(preDragSnapshot); preDragSnapshot = null; }
      // The release settles the drag, as a core slider's does.
      settleCoreInput();
    });
    if (number && number.tagName === 'INPUT') {
      number.addEventListener('change', () => { pushUndo('enlarger'); commit(number); });
    }
  }

  bindEnlargerControl('enlargerCyan', applyEnlargerFiltration);
  bindEnlargerControl('enlargerMagenta', applyEnlargerFiltration);
  bindEnlargerControl('enlargerYellow', applyEnlargerFiltration);
  bindEnlargerControl('enlargerExposure', () => {
    state.coreExposure = exposureUnitsFromStops(Number(document.getElementById('enlargerExposure').value));
    syncSliderFromState('coreExposure');
  });
  bindEnlargerControl('enlargerGrade', () => {
    state.coreContrast = contrastForGradeValue(Number(document.getElementById('enlargerGrade').value));
    syncSliderFromState('coreContrast');
  });
  document.getElementById('paradigmDigitalBtn')?.addEventListener('click', () => setControlParadigm('digital'));
  document.getElementById('paradigmEnlargerBtn')?.addEventListener('click', () => setControlParadigm('enlarger'));
  setControlParadigm(safeStorageGet(PARADIGM_STORAGE_KEY) === 'enlarger' ? 'enlarger' : 'digital', { persist: false });

  // ===========================================
  // Test strip: several patches of the photo along one axis; click to apply.
  // ===========================================
  const testStrip = { rendering: false, values: [], axisKey: null };

  function currentTestStripAxes() {
    const axes = TEST_STRIP_AXES[state.controlParadigm === 'enlarger' ? 'enlarger' : 'digital'];
    return axes.filter((axis) => !(axis.format === 'grade' && getEffectiveFilmType() !== 'bw'));
  }

  function currentTestStripAxis() {
    const select = document.getElementById('testStripAxis');
    const axes = currentTestStripAxes();
    return axes.find((axis) => axis.key === select?.value) || axes[0];
  }

  function populateTestStripAxes() {
    const select = document.getElementById('testStripAxis');
    if (!select) return;
    const previous = select.value;
    const axes = currentTestStripAxes();
    select.replaceChildren(...axes.map((axis) => {
      const option = document.createElement('option');
      option.value = axis.key;
      option.textContent = getLocalizedText(axis.label, axis.key);
      return option;
    }));
    select.value = axes.some((axis) => axis.key === previous) ? previous : axes[0].key;
  }

  function readTestStripStep(axis) {
    const input = document.getElementById('testStripStep');
    const value = Math.round(Number(input?.value));
    return Number.isFinite(value) && value >= 1 ? Math.min(100, value) : axis.step;
  }

  function setTestStripStep(step) {
    const input = document.getElementById('testStripStep');
    if (input) input.value = String(step);
  }

  // The test strip's input: the level reduced to `maxSide` with the display
  // filter, as an Image16.
  function testStripSample(level, maxSide) {
    const geometry = displayLevelGeometry(level);
    const scale = Math.min(1, maxSide / Math.max(geometry.sourceWidth, geometry.sourceHeight));
    const target = { width: Math.max(1, Math.floor(geometry.sourceWidth * scale)), height: Math.max(1, Math.floor(geometry.sourceHeight * scale)) };
    if (geometry.k === 1 && target.width >= level.width && target.height >= level.height) return level;
    return resampleDisplayLevel(level, geometry, target);
  }

  async function renderTestStrip() {
    const tiles = document.getElementById('testStripTiles');
    const button = document.getElementById('testStripRenderBtn');
    if (!tiles || testStrip.rendering) return;
    // Its own reduction of the display level (#248): main holds no display
    // negative, and the 60 MP source is never read for a 360 px strip.
    const source = state.displayLevelImageData || state.conversionSourceImageData;
    if (state.currentStep < 3 || !source || !usesSilverCoreConversion(state)) {
      tiles.replaceChildren(Object.assign(document.createElement('span'), { className: 'test-strip-empty', textContent: getLocalizedText('testStripEmpty', 'Convert a photo first.') }));
      return;
    }
    const axis = currentTestStripAxis();
    const step = readTestStripStep(axis);
    const count = Number(document.getElementById('testStripCount')?.value) || 5;
    const area = document.getElementById('testStripArea')?.value || 'full';
    const centre = Number(state[axis.key]) || 0;
    const values = testStripValues(axis, centre, step, count);
    const small = testStripSample(source, 360);
    const base = baseSizeSource();
    testStrip.rendering = true;
    testStrip.axisKey = axis.key;
    testStrip.values = values;
    if (button) button.disabled = true;
    const rendered = [];
    try {
      for (const value of values) {
        const variant = { ...state, [axis.key]: value };
        const converted = await convertFrameWithRouter({
          imageData: small,
          settings: buildRouterSettings(variant, base),
          options: { preview: true, scratch: true, includeAnalysisPreview: false }
        });
        const output = new ImageData(converted.width, converted.height);
        applyAdjustmentsToBuffer(converted, state, output, 'preview');
        rendered.push({ value, imageData: output });
      }
    } catch (error) {
      console.warn('Test strip render failed:', error);
    } finally {
      testStrip.rendering = false;
      if (button) button.disabled = false;
    }
    if (testStrip.axisKey !== axis.key) return;
    tiles.replaceChildren(...rendered.map(({ value, imageData }) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'test-strip-tile' + (value === centre ? ' current' : '');
      tile.dataset.value = String(value);
      tile.setAttribute('role', 'option');
      tile.setAttribute('aria-selected', String(value === centre));
      const surface = document.createElement('canvas');
      const sx = area === 'centre' ? Math.floor(imageData.width * 0.25) : 0;
      const sy = area === 'centre' ? Math.floor(imageData.height * 0.25) : 0;
      const sw = area === 'centre' ? Math.max(1, Math.floor(imageData.width * 0.5)) : imageData.width;
      const sh = area === 'centre' ? Math.max(1, Math.floor(imageData.height * 0.5)) : imageData.height;
      surface.width = sw;
      surface.height = sh;
      const scratch = document.createElement('canvas');
      scratch.width = imageData.width;
      scratch.height = imageData.height;
      scratch.getContext('2d').putImageData(imageData, 0, 0);
      surface.getContext('2d').drawImage(scratch, sx, sy, sw, sh, 0, 0, sw, sh);
      const label = document.createElement('span');
      label.textContent = formatAxisValue(axis, value);
      tile.append(surface, label);
      tile.addEventListener('click', (event) => applyTestStripValue(axis, value, { narrow: event.shiftKey }));
      return tile;
    }));
  }

  function applyTestStripValue(axis, value, { narrow = false } = {}) {
    if (state.currentStep < 3) return;
    pushUndo('testStrip');
    state[axis.key] = value;
    markCurrentFileDirty();
    syncSliderFromState(axis.key);
    updateEnlargerUI();
    scheduleCoreReprocess({ full: false, commit: true });
    showToast(getInterpolatedText('testStripApplied', { label: formatAxisValue(axis, value) }, `Applied ${formatAxisValue(axis, value)}`));
    if (narrow) setTestStripStep(Math.max(1, Math.round(readTestStripStep(axis) / 2)));
    void renderTestStrip();
  }

  document.getElementById('testStripRenderBtn')?.addEventListener('click', () => { void renderTestStrip(); });
  document.getElementById('testStripAxis')?.addEventListener('change', () => {
    const axis = currentTestStripAxis();
    setTestStripStep(axis.step);
    if (document.getElementById('testStripTiles')?.childElementCount) void renderTestStrip();
  });
  document.getElementById('testStripTiles')?.addEventListener('keydown', (event) => {
    const tiles = [...document.querySelectorAll('#testStripTiles .test-strip-tile')];
    if (/^[1-9]$/.test(event.key)) {
      const tile = tiles[Number(event.key) - 1];
      if (tile) { event.preventDefault(); tile.click(); }
      return;
    }
    if (event.key === '[' || event.key === ']') {
      event.preventDefault();
      const axis = currentTestStripAxis();
      const step = readTestStripStep(axis);
      setTestStripStep(event.key === '[' ? Math.max(1, Math.round(step / 2)) : Math.min(100, step * 2));
      void renderTestStrip();
    }
  });

  // ===========================================
  // Paper emulation selector (Looks drawer)
  // ===========================================
  function paperKindForState() {
    const type = getEffectiveFilmType();
    return type === 'positive' ? 'positive' : type;
  }

  function populatePaperOptions() {
    const select = document.getElementById('corePaper');
    if (!select) return;
    const ids = paperIdsForFilmKind(paperKindForState());
    const current = ids.includes(state.corePaper) ? state.corePaper : 'none';
    select.replaceChildren(...ids.map((id) => {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = id === 'none' ? getLocalizedText('paperNone', 'None') : paperProfiles[id].label;
      return option;
    }));
    select.value = current;
  }

  function updatePaperUI() {
    const section = document.getElementById('paperSection');
    const select = document.getElementById('corePaper');
    if (!section || !select) return;
    const kind = paperKindForState();
    const ids = paperIdsForFilmKind(kind);
    if (!ids.includes(state.corePaper)) state.corePaper = 'none';
    populatePaperOptions();
    const bw = kind === 'bw' && state.corePaper !== 'none';
    const toningControl = document.getElementById('corePaperToningControl');
    const strengthControl = document.getElementById('corePaperToningStrengthControl');
    if (toningControl) toningControl.style.display = bw ? '' : 'none';
    if (strengthControl) strengthControl.style.display = bw && state.corePaperToning !== 'none' ? '' : 'none';
    section.dataset.paperKind = kind;
  }

  return {
    updateEnlargerUI, updatePaperUI, populateTestStripAxes, populatePaperOptions, setEnlargerInput
  };
}
