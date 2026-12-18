import { isMonochromeFilm } from './filmTypeOverride.js';

export function mountCorrectionConsole({
  state, syncSliderFromState, markCurrentFileDirty, schedulePreviewUpdate, scheduleCoreReprocess,
  scheduleFullUpdate, pushUndo
}) {
  // ===========================================
  // SP3000-style correction console
  // Discrete-step C/M/Y/D keys writing the existing state channels, so the
  // whole undo/snapshot/batch/export machinery applies unchanged. C/M/Y hit
  // the legacy pixel channels (kept live under SilverCore on purpose); D
  // hits coreExposure and reconverts like any other core control.
  // ===========================================
  const CONSOLE_MAX_STEPS = 8; // Frontier-style key range: N ± 8
  const CONSOLE_CHANNELS = {
    cyan:    { stateKey: 'cyan',         step: 5,  commit: 'pixel', readoutId: 'consoleReadoutCyan' },
    magenta: { stateKey: 'magenta',      step: 5,  commit: 'pixel', readoutId: 'consoleReadoutMagenta' },
    yellow:  { stateKey: 'yellow',       step: 5,  commit: 'pixel', readoutId: 'consoleReadoutYellow' },
    density: { stateKey: 'coreExposure', step: 10, commit: 'core',  readoutId: 'consoleReadoutDensity' },
  };

  function consoleChannelSteps(channel) {
    return Math.round((Number(state[channel.stateKey]) || 0) / channel.step);
  }

  function consoleChannelsEnabled() {
    return document.body.dataset.photoSwitching !== 'true' && Boolean(state.processedImageData);
  }

  function consoleColorKeysEnabled() {
    return consoleChannelsEnabled() && !isMonochromeFilm(state);
  }

  function updateConsoleReadouts() {
    const enabled = consoleChannelsEnabled();
    const colorEnabled = consoleColorKeysEnabled();
    for (const [name, channel] of Object.entries(CONSOLE_CHANNELS)) {
      const readout = document.getElementById(channel.readoutId);
      if (!readout) continue;
      const steps = consoleChannelSteps(channel);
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

  function commitConsoleChannel(channel) {
    syncSliderFromState(channel.stateKey);
    markCurrentFileDirty();
    schedulePreviewUpdate();
    if (channel.commit === 'core') {
      // A key press is a commit: its exact frame leaves at once (#239).
      scheduleCoreReprocess({ full: false, commit: true });
    } else {
      scheduleFullUpdate();
    }
  }

  function nudgeConsoleChannel(name, dir) {
    const channel = CONSOLE_CHANNELS[name];
    if (!channel) return;
    const enabled = name === 'density' ? consoleChannelsEnabled() : consoleColorKeysEnabled();
    if (!enabled) return;
    const current = consoleChannelSteps(channel);
    const next = Math.max(-CONSOLE_MAX_STEPS, Math.min(CONSOLE_MAX_STEPS, current + dir));
    const nextValue = next * channel.step;
    // Snap: a press lands exactly on a step even if a detail-mode slider
    // left the value between steps.
    if (nextValue === state[channel.stateKey]) return;
    pushUndo(channel.stateKey);
    state[channel.stateKey] = nextValue;
    commitConsoleChannel(channel);
    updateConsoleReadouts();
  }

  function resetConsoleChannels() {
    if (!consoleChannelsEnabled()) return;
    const touched = Object.values(CONSOLE_CHANNELS).filter((c) => (Number(state[c.stateKey]) || 0) !== 0);
    if (touched.length === 0) return;
    pushUndo('consoleReset');
    let coreTouched = false;
    let pixelTouched = false;
    for (const channel of touched) {
      state[channel.stateKey] = 0;
      syncSliderFromState(channel.stateKey);
      if (channel.commit === 'core') coreTouched = true; else pixelTouched = true;
    }
    markCurrentFileDirty();
    schedulePreviewUpdate();
    if (coreTouched) scheduleCoreReprocess({ full: false, commit: true });
    if (pixelTouched) scheduleFullUpdate();
    updateConsoleReadouts();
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
