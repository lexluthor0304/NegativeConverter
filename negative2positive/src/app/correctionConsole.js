import { isMonochromeFilm } from './filmTypeOverride.js';
import { isPrintModel } from '../silvercore/print/printLooks.js';

// The keys of a minilab: c, m and y add a little of that colour to the print, d changes how light it
// is. On a print they move the sliders of the Print page. A recipe of an earlier colour model has
// channels of its own for them, which are applied to the finished picture.
const READOUTS = Object.freeze({ cyan: 'consoleReadoutCyan', magenta: 'consoleReadoutMagenta', yellow: 'consoleReadoutYellow', density: 'consoleReadoutDensity' });
const ON_A_PRINT = Object.freeze({
  cyan: { stateKey: 'coreCyan', step: 5, core: true }, magenta: { stateKey: 'coreTint', step: 5, core: true },
  yellow: { stateKey: 'coreTemperature', step: 5, core: true }, density: { stateKey: 'coreExposure', step: 5, core: true },
});
const ON_THE_PICTURE = Object.freeze({
  cyan: { stateKey: 'cyan', step: 5 }, magenta: { stateKey: 'magenta', step: 5 },
  yellow: { stateKey: 'yellow', step: 5 }, density: { stateKey: 'coreExposure', step: 10, core: true },
});
const MOST = 100; // the end of the sliders

export function mountCorrectionConsole({
  state, syncSliderFromState, markCurrentFileDirty, schedulePreviewUpdate, scheduleCoreReprocess,
  scheduleFullUpdate, pushUndo
}) {
  const consoleChannels = () => (isPrintModel(state.coreColorModel) ? ON_A_PRINT : ON_THE_PICTURE);
  const consoleValue = (channel) => Number(state[channel.stateKey]) || 0;

  function consoleChannelsEnabled() {
    return document.body.dataset.photoSwitching !== 'true' && Boolean(state.processedImageData);
  }

  function consoleColorKeysEnabled() {
    return consoleChannelsEnabled() && !isMonochromeFilm(state);
  }

  function updateConsoleReadouts() {
    const enabled = consoleChannelsEnabled();
    const colorEnabled = consoleColorKeysEnabled();
    for (const [name, channel] of Object.entries(consoleChannels())) {
      const readout = document.getElementById(READOUTS[name]);
      if (!readout) continue;
      const steps = Math.round(consoleValue(channel) / channel.step);
      readout.textContent = steps === 0 ? 'N' : (steps > 0 ? `+${steps}` : `−${Math.abs(steps)}`);
      readout.classList.toggle('is-live', steps !== 0);
      const channelEnabled = name === 'density' ? enabled : colorEnabled;
      const column = readout.closest('.console-channel');
      if (column) column.classList.toggle('disabled', !channelEnabled);
      document.querySelectorAll(`.console-key[data-channel="${name}"]`).forEach((key) => {
        key.disabled = !channelEnabled;
      });
    }
    const resetBtn = document.getElementById('consoleResetBtn');
    if (resetBtn) resetBtn.disabled = !enabled;
  }

  // One step to undo, whatever it moves.
  function setConsoleChannels(label, changes) {
    pushUndo(label);
    for (const [channel, value] of changes) {
      state[channel.stateKey] = value;
      syncSliderFromState(channel.stateKey);
    }
    markCurrentFileDirty();
    schedulePreviewUpdate();
    // A key press is a commit: its exact frame leaves at once (#239).
    if (changes.some(([channel]) => channel.core)) scheduleCoreReprocess({ full: false, commit: true });
    if (changes.some(([channel]) => !channel.core)) scheduleFullUpdate();
    updateConsoleReadouts();
  }

  function nudgeConsoleChannel(name, dir) {
    const channel = consoleChannels()[name];
    if (!channel || !(name === 'density' ? consoleChannelsEnabled() : consoleColorKeysEnabled())) return;
    const was = consoleValue(channel), most = Math.max(MOST, Math.abs(was));
    const value = Math.max(-most, Math.min(most, Number((was + dir * channel.step).toFixed(3))));
    if (value !== was) setConsoleChannels(channel.stateKey, [[channel, value]]);
  }

  function resetConsoleChannels() {
    if (!consoleChannelsEnabled()) return;
    const touched = Object.values(consoleChannels()).filter((channel) => consoleValue(channel) !== 0);
    if (touched.length) setConsoleChannels('consoleReset', touched.map((channel) => [channel, 0]));
  }

  document.querySelectorAll('.console-key[data-channel]').forEach((key) => {
    key.addEventListener('click', () => {
      nudgeConsoleChannel(key.dataset.channel, key.dataset.dir === '-1' ? -1 : 1);
    });
  });
  document.getElementById('consoleResetBtn')?.addEventListener('click', resetConsoleChannels);
  // The keys are off while a photo is switching, and the settings of the
  // photo that arrives are restored during the switch: when it ends, by any
  // of its exits, the keys follow.
  if (typeof MutationObserver === 'function') {
    new MutationObserver(updateConsoleReadouts).observe(document.body, { attributes: true, attributeFilter: ['data-photo-switching'] });
  }

  return {
    updateConsoleReadouts, nudgeConsoleChannel, resetConsoleChannels
  };
}
