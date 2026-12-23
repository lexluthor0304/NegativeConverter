import { learnedDefaultsKey, learnedDelta, recordLearnedObservation, applyLearnedDefaults, snapLearnedDefaults } from './learnedDefaults.js';
import { readLearnedDefaults, writeLearnedDefaults, resetLearnedDefaults } from './learnedDefaultsStore.js';

export function mountLearningControls({
  state, sliderBindingMap, getCurrentQueueItem, extractCurrentSettings, getInterpolatedText,
  getLocalizedText, appConfirm
}) {
  queueMicrotask(mountLearningUI);

  const learnedRecords = new Map();
  let learningEpoch = 0;
  const learnedReady = readLearnedDefaults().then(records => {
    for (const record of records) learnedRecords.set(record.key, record);
    updateLearningUI();
  }).catch(error => console.warn('Learned defaults storage unavailable:', error));
  // The `userEdited` a recipe computed for `item` as for a fresh file
  // decides with (learned defaults, the roll's film type). A photo left
  // inside a two-stage window without a recipe (#255) decides as that
  // window's pass began (`pendingUserEdited`, leaveProvisionalPhoto): its
  // edits come back through `pendingEdits`, and its own `userEdited` stays
  // set, so the automatic roll import still leaves it alone.
  function importUserEdited(item) {
    return Boolean(item && !item.settings && typeof item.pendingUserEdited === 'boolean' ? item.pendingUserEdited : item?.userEdited);
  }
  // `userEdited` lets the settle of a two-stage import (#255) decide as the
  // import did when its provisional pass began.
  function learnsImportDefaults(item, userEdited = importUserEdited(item)) {
    return Boolean(item && !item.savedSettings && !userEdited);
  }
  // Learned values snapped as the photo's sliders snap them when it is
  // opened (syncSliderFromState): a photo exported without being opened, or
  // left inside a two-stage window (#255), gets the recipe it shows.
  function snapLearned(settings) {
    return snapLearnedDefaults(settings, (key, value) => {
      for (const binding of sliderBindingMap.values()) if (binding.stateKey === key) return binding.normalize(value);
      return value;
    });
  }
  async function learnedImportSettings(settings, item, { userEdited = importUserEdited(item) } = {}) {
    if (!learnsImportDefaults(item, userEdited)) return settings;
    await learnedReady;
    item.automaticDefaults ||= structuredClone(settings);
    const key = learnedDefaultsKey(settings, state.rollMetadata);
    return snapLearned(applyLearnedDefaults(settings, learnedRecords.get(key)));
  }
  // The same learned values for a provisional render, without recording
  // `automaticDefaults`: only the final (post-detection) settings may.
  async function provisionalLearnedSettings(settings, item) {
    if (!learnsImportDefaults(item)) return settings;
    await learnedReady;
    return snapLearned(applyLearnedDefaults(settings, learnedRecords.get(learnedDefaultsKey(settings, state.rollMetadata))));
  }
  let learningWrites = Promise.resolve();
  function learnFromExport(item) {
    if (!item || item.savedSettings || !item.automaticDefaults || !item.touchedKeys?.size) return Promise.resolve();
    const final = item === getCurrentQueueItem() ? extractCurrentSettings() : item.settings;
    if (!final) return Promise.resolve();
    const key = learnedDefaultsKey(final, state.rollMetadata);
    const delta = learnedDelta(item.automaticDefaults, final, [...item.touchedKeys]);
    const epoch = learningEpoch;
    learningWrites = learningWrites.then(async () => {
      await learnedReady;
      if (epoch !== learningEpoch) return;
      const record = recordLearnedObservation(learnedRecords.get(key), { key, rollId: item.importId, frameId: item.id, delta });
      if (!record) return;
      await writeLearnedDefaults(record);
      if (epoch !== learningEpoch) return;
      learnedRecords.set(key, record); updateLearningUI();
    }).catch(error => console.warn('Could not save learned defaults:', error));
    return learningWrites;
  }
  function updateLearningUI() {
    const line = document.getElementById('learnedDefaultsCount');
    if (!line) return;
    line.dataset.count = String(learnedRecords.size);
    line.textContent = getInterpolatedText('learnedDefaultsCount', { count: learnedRecords.size }, `Your preferences are kept for ${learnedRecords.size} films`);
    // Nothing learned yet is nothing to forget.
    line.parentElement.hidden = !learnedRecords.size;
  }
  // Mounted below with the workspace, and kept local to this device.
  function mountLearningUI() {
    const content = document.getElementById('studioDevice');
    if (!content) return;
    const line = document.createElement('div'); line.id = 'learnedDefaultsLine';
    const label = document.createElement('span'); label.id = 'learnedDefaultsCount';
    const button = document.createElement('button'); button.type = 'button'; button.id = 'resetLearnedDefaults';
    button.dataset.i18n = 'learnedDefaultsReset'; button.textContent = getLocalizedText('learnedDefaultsReset', 'Reset');
    button.addEventListener('click', async () => {
      if (!await appConfirm(getLocalizedText('learnedDefaultsResetConfirm', 'Reset the learned defaults on this device?'))) return;
      learningEpoch++;
      await learningWrites;
      await resetLearnedDefaults(); learnedRecords.clear(); updateLearningUI();
    });
    line.append(label, button); content.append(line); updateLearningUI();
  }

  return {
    updateLearningUI, learnedImportSettings, learnFromExport, importUserEdited,
    provisionalLearnedSettings, snapLearned, learnedRecords
  };
}
