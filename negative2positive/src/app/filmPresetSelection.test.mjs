import assert from 'node:assert/strict';
import { createFilmPresetSelection } from './filmPresetSelection.js';
import { filmPresets } from '../silvercore/engine/FilmPresets.js';

const selected = [], commits = patch => selected.push(patch);
let frame = 1, revision = 0, failures = 0, restored = 0;
let pending = Promise.withResolvers(), table;
const select = createFilmPresetSelection({
  frameGeneration: () => frame,
  editRevision: () => revision,
  restoreSelection: () => restored++,
  onFailure: () => failures++,
  loaded: () => table, load: () => pending.promise,
});

const first = select('frontier-lab', commits);
const last = select('gold-warm', commits);
assert.equal(selected.length, 0, 'no changes before the lazy table is ready');
pending.resolve(filmPresets);
assert.equal(await first, false);
assert.equal(await last, true);
assert.deepEqual(selected.map(patch => patch.coreFilmPreset), ['gold-warm']);
assert.equal(restored, 0);

pending = Promise.withResolvers();
const cancelled = select('frontier-lab', commits);
assert.equal(select('none', commits), true);
pending.resolve(filmPresets);
assert.equal(await cancelled, false);
assert.deepEqual(selected.at(-1), { coreFilmPreset: 'none' });

pending = Promise.withResolvers();
const previous = select('frontier-lab', commits);
frame++;
pending.resolve(filmPresets);
assert.equal(await previous, false);
assert.equal(restored, 0, 'must not change a different photo');
const undone = select('frontier-lab', commits);
revision++;
assert.equal(await undone, false);
assert.equal(restored, 1, 'a newer edit invalidates the outstanding request');
assert.equal(selected.length, 2);

pending = Promise.withResolvers();
const failed = select('frontier-lab', commits);
pending.reject(new Error('offline'));
assert.equal(await failed, false);
assert.equal(restored, 2);
assert.equal(failures, 1);
assert.equal(selected.length, 2);

table = filmPresets;
assert.equal(select('missing', commits), false);
assert.equal(failures, 2);
assert.equal(select('frontier-lab', commits), true);
assert.deepEqual(selected.at(-1), {
  coreFilmPreset: 'frontier-lab', coreEnhancedProfile: 'frontier', coreSaturation: 125,
  coreGlow: 12, coreFade: 11, coreShadows: -24, coreHighlights: -6, coreBlacks: 0, coreWhites: 2
});
for (const [id, preset] of Object.entries(filmPresets)) {
  assert.equal(select(id, patch => {
    assert.equal(patch.coreFilmPreset, id);
    for (const field of ['saturation', 'highlights', 'shadows', 'blacks', 'whites', 'fade', 'glow']) {
      assert.equal(patch['core' + field[0].toUpperCase() + field.slice(1)], preset.settings[field], id);
    }
  }), true);
}
console.log('Film presets: same-frame selection, cancellation, undo, load failure, retry and table parity passed');
