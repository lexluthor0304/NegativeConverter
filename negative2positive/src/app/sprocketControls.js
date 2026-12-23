import { isMonochromePositive } from './filmTypeOverride.js';
import { frameNumberFor } from './analogMetadata.js';
import { interpolateText } from './textUtils.js';
import { DEFAULT_SPROCKET_EDGE_MARKINGS } from './sprocketFrame.js';
import { EDGE_STYLE_AUTO, EDGE_STYLE_CUSTOM, EDGE_STYLE_COLORS, EDGE_STYLE_LABEL_KEYS, applyEdgeMarkingStyle, edgeFilmFor, edgeFilmValue, edgeMarkingStyle, edgeStyleDx, parseEdgeFilmValue, resolveAutoEdgeStyle } from '../analysis/edgeMarkingStyles.js';

export function createSprocketControls({
  state, sprocketPreviewBtn, getWorkspace, getLanguage, displayBorderNeighbourFrames, getLocalizedText,
  createSprocketEdgeSettings, updatePreview, refreshGlBorderSmear, displayNegative, renderHistogram,
  setSprocketPreviewEnabled
}) {
  const SPROCKET_EDGE_CONTROL_IDS = Object.freeze({
    style: 'sprocketStyleSelect',
    textEnabled: 'sprocketTextEnabledInput',
    frameNumberEnabled: 'sprocketFrameNumberEnabledInput',
    dxEnabled: 'sprocketDxEnabledInput',
    halfFrameMarksEnabled: 'sprocketHalfFrameMarksEnabledInput',
    overexposedSprockets: 'sprocketOverexposureEnabledInput',
    neighbourFrames: 'sprocketNeighbourFramesInput',
    natural: 'sprocketNaturalInput',
    text: 'sprocketTextInput',
    frameNumber: 'sprocketFrameNumberInput',
    frameNumberHole: 'sprocketFrameNumberHoleInput',
    firstHoleOffsetMm: 'sprocketFirstHoleOffsetInput',
    dx1: 'sprocketDx1Input',
    dx2: 'sprocketDx2Input',
    overexposureStrength: 'sprocketOverexposureStrengthInput',
    fontStyle: 'sprocketFontStyleSelect',
    fontFamily: 'sprocketFontFamilyInput',
    holeColor: 'sprocketHoleColorInput',
    letteringColor: 'sprocketLetteringColorInput',
    overexposureColor: 'sprocketGlowColorInput'
  });

  function canPreviewSprocketFrame() {
    if (state.beforeAfterActive || state.cropping || state.samplingMode) return false;
    return Boolean(
      (state.currentStep >= 3 && state.processedImageData)
      || state.croppedImageData
      || state.originalImageData
    );
  }

  function updateSprocketControlsUI() {
    const previewEnabled = Boolean(state.sprocketPreviewEnabled);
    if (sprocketPreviewBtn) {
      sprocketPreviewBtn.disabled = !canPreviewSprocketFrame();
      sprocketPreviewBtn.classList.toggle('active', previewEnabled);
      sprocketPreviewBtn.setAttribute('aria-pressed', previewEnabled ? 'true' : 'false');
    }

    const exportSprocketBtn = document.getElementById('exportSprocketBtn');
    if (exportSprocketBtn) {
      exportSprocketBtn.classList.toggle('active', Boolean(state.exportSprocketHolesEnabled));
      exportSprocketBtn.setAttribute('aria-pressed', state.exportSprocketHolesEnabled ? 'true' : 'false');
    }

    const sprocketSettingsSection = document.getElementById('sprocketSettingsSection');
    if (sprocketSettingsSection) {
      const hasImage = state.originalImageData || state.croppedImageData || state.processedImageData;
      sprocketSettingsSection.style.display = hasImage ? '' : 'none';
    }
    syncSprocketEdgeSettingsUI();
    getWorkspace()?.sync();
  }

  // Edge text and frame number default to the roll's stock and this frame's
  // number while the user has not typed their own values. A batch export
  // passes the edge markings its job started with (#241).
  function getSprocketFrameComposeOptions(settings = state, position = state.currentFileIndex, sprocketEdge = state.sprocketEdge) {
    const edge = { ...sprocketEdge, fontLocale: getLanguage() };
    const roll = state.rollMetadata || {};
    const frame = settings === state || !settings ? state.frameMetadata : settings.frameMetadata;
    if (edge.style === EDGE_STYLE_AUTO) Object.assign(edge, resolveAutoEdgeMarkings(edge, settings));
    // Films whose rolls print different codes draw one per roll.
    edge.rollSeed = [roll.rollName, roll.date].filter(Boolean).join('|');
    if (roll.stock && (!edge.text || edge.text === DEFAULT_SPROCKET_EDGE_MARKINGS.text)) edge.text = roll.stock.toUpperCase();
    const number = parseInt(frameNumberFor(frame, position), 10);
    if (Number.isFinite(number) && edge.frameNumber === DEFAULT_SPROCKET_EDGE_MARKINGS.frameNumber) edge.frameNumber = Math.max(0, Math.min(99, number));
    // The open photo's border preview shows its neighbours as far as they
    // are rendered; an export renders its own (applySprocketFrameForExport).
    if (edge.neighbourFrames && settings === state && state.sprocketPreviewEnabled) return { edgeMarkings: edge, neighbourFrames: displayBorderNeighbourFrames() };
    return { edgeMarkings: edge };
  }

  // "Auto": the film this photo was found to be (its film edge, then the
  // roll's stock), drawn in that brand's style with the film's own edge
  // text, colour and DX number unless the user changed them. A film of a
  // brand without a style, or no film at all, draws the border as before.
  // Each photo of a batch resolves on its own settings.
  function autoEdgeResolution(settings = state) {
    const filmEdge = (settings && settings !== state ? settings.filmEdge : state.filmEdge) || null;
    // A clear code on a dense rebate on a colour negative is a border drawn
    // on a positive (this app's own, say): the film edge reader does not
    // apply it, and neither does the style.
    // On a B&W positive, a clear code on B&W film is its reversal edge print.
    const reversalRead = filmEdge?.filmKind === 'bw' && isMonochromePositive(settings);
    const read = filmEdge?.found && !(filmEdge.polarity === 'light' && filmEdge.filmKind !== 'positive' && !reversalRead) ? filmEdge : null;
    const names = [];
    if (read?.filmName) names.push(read.filmName);
    if (state.rollMetadata?.stock) names.push(state.rollMetadata.stock);
    const resolved = resolveAutoEdgeStyle({ filmNames: names, dxNumber: read ? read.dxNumber : null });
    // The frame number printed beside this photo on the film, when the
    // reader saw it (the whole frame's code, not a half-frame "A").
    const printed = (read?.frames || []).filter((f) => !f.halfFrame).map((f) => f.frameNumber).sort((a, b) => a - b);
    if (resolved && printed.length) resolved.frameNumber = printed[Math.floor(printed.length / 2)];
    return resolved;
  }

  function resolveAutoEdgeMarkings(edge, settings = state) {
    const resolved = autoEdgeResolution(settings);
    if (!resolved) return { style: EDGE_STYLE_CUSTOM };
    const style = edgeMarkingStyle(resolved.style);
    const textUntouched = !edge.text || edge.text === DEFAULT_SPROCKET_EDGE_MARKINGS.text;
    const colorUntouched = [DEFAULT_SPROCKET_EDGE_MARKINGS.letteringColor, ...EDGE_STYLE_COLORS].includes(String(edge.letteringColor).toLowerCase());
    const dxUntouched = edge.dx1 === DEFAULT_SPROCKET_EDGE_MARKINGS.dx1 && edge.dx2 === DEFAULT_SPROCKET_EDGE_MARKINGS.dx2;
    const next = { style: resolved.style };
    if (textUntouched) next.text = resolved.text;
    if (colorUntouched) next.letteringColor = resolved.letteringColor;
    if (resolved.dx) [next.dx1, next.dx2] = resolved.dx;
    else if (dxUntouched) [next.dx1, next.dx2] = edgeStyleDx(style, next.text ?? edge.text);
    if (Number.isInteger(resolved.frameNumber) && edge.frameNumber === DEFAULT_SPROCKET_EDGE_MARKINGS.frameNumber) next.frameNumber = resolved.frameNumber;
    return next;
  }

  function edgeStyleLabel(id) {
    return getLocalizedText(EDGE_STYLE_LABEL_KEYS[id] || 'filmEdgeStyleCustom', id);
  }

  // The film list with "Auto" naming the film it draws for the current
  // photo (the style, for a film of that brand the list does not have), and
  // the text field's suggestions for the chosen style.
  function syncSprocketStyleUI(settings) {
    const select = document.getElementById('sprocketStyleSelect');
    if (select) {
      const auto = select.querySelector(`option[value="${EDGE_STYLE_AUTO}"]`);
      if (auto) {
        const resolved = autoEdgeResolution();
        const target = resolved ? (edgeFilmFor(resolved.style, resolved.text)?.name || edgeStyleLabel(resolved.style)) : getLocalizedText('filmEdgeStyleAutoNone', 'standard');
        auto.textContent = interpolateText(getLocalizedText('filmEdgeStyleAutoFor', 'Auto ({film})'), { film: target });
      }
    }
    const list = document.getElementById('sprocketTextSuggestions');
    if (list) {
      const resolvedId = settings.style === EDGE_STYLE_AUTO ? autoEdgeResolution()?.style : settings.style;
      const stocks = edgeMarkingStyle(resolvedId)?.stocks || [];
      if (list.dataset.style !== String(resolvedId)) {
        list.replaceChildren(...stocks.map((stock) => Object.assign(document.createElement('option'), { value: stock })));
        list.dataset.style = String(resolvedId);
      }
    }
  }

  // The dropdown shows the film the style and edge text are. With a text
  // of no stock (typed by hand) it keeps the film it shows while that film
  // is of the same style, otherwise the style's first film.
  function syncSprocketFilmSelect(settings) {
    const select = document.getElementById(SPROCKET_EDGE_CONTROL_IDS.style);
    if (!select || document.activeElement === select) return;
    if (!edgeFilmFor(settings.style, settings.text) && parseEdgeFilmValue(select.value).style === settings.style && select.selectedIndex >= 0) return;
    select.value = edgeFilmValue(settings.style, settings.text);
  }

  function syncSprocketEdgeSettingsUI() {
    const settings = createSprocketEdgeSettings(state.sprocketEdge);
    syncSprocketStyleUI(settings);
    const setChecked = (key, value) => {
      const el = document.getElementById(SPROCKET_EDGE_CONTROL_IDS[key]);
      if (el) el.checked = Boolean(value);
    };
    const setValue = (key, value) => {
      const el = document.getElementById(SPROCKET_EDGE_CONTROL_IDS[key]);
      if (el && document.activeElement !== el) el.value = value;
    };

    setChecked('textEnabled', settings.textEnabled);
    setChecked('frameNumberEnabled', settings.frameNumberEnabled);
    setChecked('dxEnabled', settings.dxEnabled);
    setChecked('halfFrameMarksEnabled', settings.halfFrameMarksEnabled);
    setChecked('overexposedSprockets', settings.overexposedSprockets);
    setChecked('neighbourFrames', settings.neighbourFrames);
    setChecked('natural', settings.natural > 0);
    setValue('text', settings.text);
    setValue('frameNumber', settings.frameNumber);
    setValue('frameNumberHole', settings.frameNumberHole);
    setValue('firstHoleOffsetMm', settings.firstHoleOffsetMm);
    setValue('dx1', settings.dx1);
    setValue('dx2', settings.dx2);
    setValue('overexposureStrength', settings.overexposureStrength);
    setValue('fontStyle', settings.fontStyle);
    setValue('fontFamily', settings.fontFamily);
    setValue('holeColor', settings.holeColor);
    setValue('letteringColor', settings.letteringColor);
    setValue('overexposureColor', settings.overexposureColor);
    syncSprocketFilmSelect(settings);
  }

  function readSprocketEdgeSettingsFromUI() {
    const getEl = (key) => document.getElementById(SPROCKET_EDGE_CONTROL_IDS[key]);
    const getChecked = (key) => Boolean(getEl(key)?.checked);
    const getValue = (key, fallback = '') => {
      const el = getEl(key);
      return el ? el.value : fallback;
    };
    return createSprocketEdgeSettings({
      style: getEl('style') ? parseEdgeFilmValue(getEl('style').value).style : (state.sprocketEdge?.style || EDGE_STYLE_CUSTOM),
      textEnabled: getChecked('textEnabled'),
      frameNumberEnabled: getChecked('frameNumberEnabled'),
      dxEnabled: getChecked('dxEnabled'),
      halfFrameMarksEnabled: getChecked('halfFrameMarksEnabled'),
      overexposedSprockets: getChecked('overexposedSprockets'),
      neighbourFrames: getChecked('neighbourFrames'),
      natural: getChecked('natural') ? 1 : 0,
      text: getValue('text', DEFAULT_SPROCKET_EDGE_MARKINGS.text),
      frameNumber: getValue('frameNumber', DEFAULT_SPROCKET_EDGE_MARKINGS.frameNumber),
      frameNumberHole: getValue('frameNumberHole', DEFAULT_SPROCKET_EDGE_MARKINGS.frameNumberHole),
      firstHoleOffsetMm: getValue('firstHoleOffsetMm', DEFAULT_SPROCKET_EDGE_MARKINGS.firstHoleOffsetMm),
      dx1: getValue('dx1', DEFAULT_SPROCKET_EDGE_MARKINGS.dx1),
      dx2: getValue('dx2', DEFAULT_SPROCKET_EDGE_MARKINGS.dx2),
      overexposureStrength: getValue('overexposureStrength', DEFAULT_SPROCKET_EDGE_MARKINGS.overexposureStrength),
      fontStyle: getValue('fontStyle', DEFAULT_SPROCKET_EDGE_MARKINGS.fontStyle),
      fontFamily: getValue('fontFamily', DEFAULT_SPROCKET_EDGE_MARKINGS.fontFamily),
      holeColor: getValue('holeColor', DEFAULT_SPROCKET_EDGE_MARKINGS.holeColor),
      letteringColor: getValue('letteringColor', DEFAULT_SPROCKET_EDGE_MARKINGS.letteringColor),
      overexposureColor: getValue('overexposureColor', DEFAULT_SPROCKET_EDGE_MARKINGS.overexposureColor)
    });
  }

  function refreshSprocketPreviewAfterSettingsChange() {
    updateSprocketControlsUI();
    if (!state.sprocketPreviewEnabled) return;

    if (state.currentStep >= 3 && state.processedImageData) {
      updatePreview();
      // Overexposed sprockets on the GL display: the smear follows once (#253).
      refreshGlBorderSmear();
      return;
    }

    const sourceData = state.croppedImageData || state.originalImageData;
    if (sourceData) {
      displayNegative(sourceData);
      renderHistogram(sourceData);
    }
  }

  function handleSprocketEdgeSettingsChange(event) {
    const styleSelect = document.getElementById(SPROCKET_EDGE_CONTROL_IDS.style);
    if (event?.target && event.target === styleSelect) {
      // Choosing a film puts its style, edge text, colour, DX number and
      // switches in the controls; changing one of them afterwards keeps
      // the style.
      const current = createSprocketEdgeSettings(state.sprocketEdge);
      const chosen = parseEdgeFilmValue(styleSelect.value);
      const next = applyEdgeMarkingStyle(current, chosen.style, chosen.text);
      if (next.style === EDGE_STYLE_AUTO) {
        next.text = DEFAULT_SPROCKET_EDGE_MARKINGS.text;
        next.letteringColor = DEFAULT_SPROCKET_EDGE_MARKINGS.letteringColor;
        next.dx1 = DEFAULT_SPROCKET_EDGE_MARKINGS.dx1;
        next.dx2 = DEFAULT_SPROCKET_EDGE_MARKINGS.dx2;
      }
      state.sprocketEdge = createSprocketEdgeSettings(next);
      syncSprocketEdgeSettingsUI();
    } else {
      const previous = state.sprocketEdge;
      state.sprocketEdge = readSprocketEdgeSettingsFromUI();
      // A stock typed or picked in the text field brings its own DX number
      // (Delta 100, 400 and 3200 differ) while the DX fields still hold the
      // previous stock's.
      const style = edgeMarkingStyle(state.sprocketEdge.style);
      if (event?.target?.id === SPROCKET_EDGE_CONTROL_IDS.text) syncSprocketFilmSelect(state.sprocketEdge);
      if (style?.dxByStock && event?.target?.id === SPROCKET_EDGE_CONTROL_IDS.text && previous) {
        const before = edgeStyleDx(style, previous.text), after = edgeStyleDx(style, state.sprocketEdge.text);
        if (state.sprocketEdge.dx1 === before[0] && state.sprocketEdge.dx2 === before[1] && (after[0] !== before[0] || after[1] !== before[1])) {
          state.sprocketEdge = createSprocketEdgeSettings({ ...state.sprocketEdge, dx1: after[0], dx2: after[1] });
          syncSprocketEdgeSettingsUI();
        }
      }
    }
    // 枠の設定を触ったら、その結果をすぐ見せる。書き出し指定は変更しない。
    if (canPreviewSprocketFrame() && !state.sprocketPreviewEnabled) {
      setSprocketPreviewEnabled(true);
      return;
    }
    refreshSprocketPreviewAfterSettingsChange();
  }

  function bindSprocketControls() {
    Object.values(SPROCKET_EDGE_CONTROL_IDS).forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const eventName = (
        el.tagName === 'SELECT'
        || el.type === 'checkbox'
        || el.type === 'color'
      ) ? 'change' : 'input';
      el.addEventListener(eventName, handleSprocketEdgeSettingsChange);
    });
    syncSprocketEdgeSettingsUI();
  }

  return {
    refreshSprocketPreviewAfterSettingsChange, updateSprocketControlsUI, getSprocketFrameComposeOptions,
    syncSprocketEdgeSettingsUI, autoEdgeResolution, bindSprocketControls
  };
}
