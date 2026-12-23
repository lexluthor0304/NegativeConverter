import { getLoadedFilmPresets, loadFilmPresets } from '../silvercore/engine/filmPresetsLoader.js';
import { presetOnPrint } from '../silvercore/print/printLooks.js';

const fields = {
  saturation: 'coreSaturation', glow: 'coreGlow', fade: 'coreFade',
  shadows: 'coreShadows', highlights: 'coreHighlights', blacks: 'coreBlacks', whites: 'coreWhites'
};

// Both the picker and the DX action must prepare all settings before touching
// the active recipe, its history, the GPU profile or the saved roll.
function presetPatch(id, presets, prints) {
  const patch = { coreFilmPreset: id };
  if (id === 'none') return patch;
  const settings = presets?.[id]?.settings;
  if (!settings) return null;
  // The adapter takes the rest of the preset the same way (withPrintLook).
  const values = prints && presets[id].category !== 'positive' ? presetOnPrint(settings) : settings;
  if (values.enhancedProfile) patch.coreEnhancedProfile = values.enhancedProfile;
  for (const [from, to] of Object.entries(fields)) {
    if (values[from] !== undefined) patch[to] = values[from];
  }
  return patch;
}

export function createFilmPresetSelection({
  frameGeneration, editRevision, restoreSelection, onFailure, prints = () => false,
  loaded = getLoadedFilmPresets, load = loadFilmPresets
}) {
  let sequence = 0;
  return function selectFilmPreset(presetId, commit) {
    const id = String(presetId || 'none');
    const request = ++sequence;
    const frame = frameGeneration();
    const revision = editRevision();
    function finish(presets) {
      if (request !== sequence || frame !== frameGeneration()) return false;
      if (revision !== editRevision()) {
        restoreSelection();
        return false;
      }
      const patch = presetPatch(id, presets, prints());
      if (!patch) {
        restoreSelection();
        onFailure();
        return false;
      }
      commit(patch);
      return true;
    }
    const table = loaded();
    if (id === 'none' || table) return finish(table);
    return load().then(finish, () => finish(null));
  };
}
