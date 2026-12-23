import { numericEdit } from './numericEdit.js';

// Two presses on a slider or its name take it back to rest.
const DOUBLE_PRESS_MS = 400;

export function createEditorBindings({
  schedulePreviewUpdate, state, markCurrentFileDirty, scheduleFullUpdate, captureSnapshot,
  noteManualEdit, commitUndoSnapshot, pushUndo, getLocalizedText = (key, text) => text
}) {
  const sliderBindings = [];
  const sliderBindingMap = new Map();
  const selectBindings = [];
  const checkboxBindings = [];

  function getStepDecimals(step) {
    const text = String(step);
    if (text.includes('e-')) {
      const exp = Number.parseInt(text.split('e-')[1], 10);
      return Number.isFinite(exp) ? exp : 0;
    }
    const dotIndex = text.indexOf('.');
    return dotIndex >= 0 ? (text.length - dotIndex - 1) : 0;
  }

  function normalizeSliderValue(value, min, max, step, decimals) {
    if (!Number.isFinite(value)) return min;

    let nextValue = Math.min(max, Math.max(min, value));
    if (Number.isFinite(step) && step > 0) {
      nextValue = min + (Math.round((nextValue - min) / step) * step);
    }
    return Number(nextValue.toFixed(decimals));
  }

  function formatSliderValue(value, decimals) {
    return decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
  }

  function setupSlider(id, stateKey, options = {}) {
    const slider = document.getElementById(id);
    const valueInput = document.getElementById(id + 'Value');
    if (!slider || !valueInput) return;

    // The number box may reach further than the slider: that shows the range that is used, and
    // widens for a value beyond it.
    const limit = (name) => { const own = Number.parseFloat(valueInput[name]); return Number.isFinite(own) ? own : Number.parseFloat(slider[name]); };
    const min = Math.min(limit('min'), Number.parseFloat(slider.min));
    const max = Math.max(limit('max'), Number.parseFloat(slider.max));
    const reach = (value) => { if (value < Number(slider.min) || value > Number(slider.max)) { slider.min = String(min); slider.max = String(max); } };
    const step = Number.parseFloat(slider.step || '1');
    const decimals = Number.isInteger(options.decimals) ? options.decimals : getStepDecimals(step);
    const format = options.format || ((value) => formatSliderValue(value, decimals));
    const normalize = (rawValue) => normalizeSliderValue(rawValue, min, max, step, decimals);
    const onInput = typeof options.onInput === 'function' ? options.onInput : null;
    const onCommit = typeof options.onCommit === 'function' ? options.onCommit : null;

    const syncUI = (value) => {
      reach(value);
      slider.value = String(value);
      valueInput.value = format(value);
    };

    // The value the input handler last asked for. A commit (`change`, or
    // value-box Enter/blur) repeats it; asking again would queue a duplicate
    // conversion of the frame already shown.
    const binding = { id, stateKey, slider, valueInput, normalize, format, reach, lastInputValue: null, onSync: typeof options.onSync === 'function' ? options.onSync : null };
    const handleInput = (value) => {
      if (onInput) onInput(value);
      else schedulePreviewUpdate();
      binding.lastInputValue = value;
    };

    const applyValue = (rawValue, commitFull = false) => {
      const value = normalize(rawValue);
      const unchanged = commitFull && value === binding.lastInputValue && state[stateKey] === value;
      state[stateKey] = value;
      syncUI(value);
      markCurrentFileDirty();
      if (!unchanged) handleInput(value);
      if (commitFull) {
        if (onCommit) onCommit(value);
        else scheduleFullUpdate();
      }
    };

    const edit = numericEdit({
      read: () => state[stateKey], owner: () => state.loadedFile,
      capture: () => captureSnapshot(stateKey),
      commit: snapshot => { noteManualEdit(stateKey); commitUndoSnapshot(snapshot); }
    });
    slider.addEventListener('input', () => {
      const value = normalize(Number.parseFloat(slider.value));
      edit.begin(value);
      applyValue(value, false);
    });
    let movedAt = -Infinity;
    slider.addEventListener('change', () => {
      const value = normalize(Number.parseFloat(slider.value));
      edit.begin(value);
      if (edit.finish(value)) movedAt = performance.now();
      applyValue(value, true);
    });
    const rest = () => normalize(Number(options.rest ? options.rest() : slider.defaultValue));
    const goToRest = () => {
      const value = rest();
      if (slider.disabled || state[stateKey] === value) return;
      // The first of the two presses may have moved the slider: one step to undo, not two.
      if (performance.now() - movedAt > 2 * DOUBLE_PRESS_MS) {
        edit.begin(value);
        edit.finish(value);
      }
      applyValue(value, true);
    };
    const name = document.getElementById(slider.getAttribute('aria-labelledby'));
    for (const target of [slider, name]) {
      let pressed = { time: -Infinity };
      target?.addEventListener('pointerup', (event) => {
        const again = event.timeStamp - pressed.time < DOUBLE_PRESS_MS
          && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < (event.pointerType === 'mouse' ? 8 : 24);
        pressed = again ? { time: -Infinity } : { time: event.timeStamp, x: event.clientX, y: event.clientY };
        // After the slider's own `change` for this press.
        if (again) setTimeout(goToRest);
      });
    }
    if (!slider.title) {
      slider.dataset.i18nTitle = 'sliderRest';
      slider.title = getLocalizedText('sliderRest', 'Double-click to reset');
    }
    valueInput.addEventListener('input', () => {
      const parsed = Number.parseFloat(valueInput.value);
      if (!Number.isFinite(parsed)) return;
      const value = normalize(parsed);
      edit.begin(value);
      state[stateKey] = value;
      reach(value);
      slider.value = String(value);
      markCurrentFileDirty();
      handleInput(value);
    });

    const commitFromInput = () => {
      const parsed = Number.parseFloat(valueInput.value);
      const value = Number.isFinite(parsed) ? normalize(parsed) : state[stateKey];
      edit.begin(value);
      if (edit.finish(value)) applyValue(value, true);
      else syncUI(value);
    };

    valueInput.addEventListener('blur', commitFromInput);
    valueInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commitFromInput();
      }
    });

    sliderBindings.push(binding);
    sliderBindingMap.set(id, binding);
    syncUI(normalize(state[stateKey]));
  }

  function syncSliderFromState(id) {
    const binding = sliderBindingMap.get(id);
    if (!binding) return;
    const value = binding.normalize(Number.parseFloat(state[binding.stateKey]));
    state[binding.stateKey] = value;
    binding.reach(value);
    binding.slider.value = String(value);
    binding.valueInput.value = binding.format(value);
    // State set from outside the slider was not asked for by its input
    // handler, so the next commit of this value must not be skipped.
    binding.lastInputValue = null;
    if (binding.onSync) binding.onSync(value);
  }

  function syncAllSlidersFromState() {
    sliderBindings.forEach(binding => syncSliderFromState(binding.id));
  }

  function setupSelect(id, stateKey, options = {}) {
    const select = document.getElementById(id);
    if (!select) return;
    const onChange = typeof options.onChange === 'function' ? options.onChange : null;

    if (typeof state[stateKey] === 'string' && select.value !== state[stateKey]) {
      select.value = state[stateKey];
    }

    select.addEventListener('change', () => {
      // Deferred choices own their undo point. A second selection, even
      // reverting to the current value, must cancel a pending choice.
      if (options.onSelect) return options.onSelect(select.value);
      if (state[stateKey] === select.value) return;
      pushUndo(stateKey);
      state[stateKey] = select.value;
      markCurrentFileDirty();
      if (onChange) onChange(select.value);
      else scheduleFullUpdate();
    });

    selectBindings.push({ id, stateKey, select });
  }

  function setupCheckbox(id, stateKey, options = {}) {
    const checkbox = document.getElementById(id);
    if (!checkbox) return;
    const onChange = typeof options.onChange === 'function' ? options.onChange : null;

    checkbox.checked = Boolean(state[stateKey]);
    checkbox.addEventListener('change', () => {
      pushUndo(stateKey);
      state[stateKey] = Boolean(checkbox.checked);
      markCurrentFileDirty();
      if (onChange) onChange(state[stateKey]);
      else schedulePreviewUpdate();
    });

    checkboxBindings.push({ id, stateKey, checkbox });
  }

  function syncAllSelectsFromState() {
    selectBindings.forEach(({ select, stateKey }) => {
      const value = String(state[stateKey] ?? '');
      if (select.value !== value) select.value = value;
    });
  }

  function syncAllCheckboxesFromState() {
    checkboxBindings.forEach(({ checkbox, stateKey }) => {
      checkbox.checked = Boolean(state[stateKey]);
    });
  }

  return {
    syncAllSelectsFromState, syncSliderFromState, setupSlider, setupSelect, setupCheckbox,
    syncAllSlidersFromState, syncAllCheckboxesFromState, sliderBindingMap, normalizeSliderValue
  };
}
