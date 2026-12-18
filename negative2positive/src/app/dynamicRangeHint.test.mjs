import { studioSource } from './controllerTestSource.mjs';
// Standalone Node test for the editor's side of dynamic range compression -
// run with: node negative2positive/src/app/dynamicRangeHint.test.mjs
//
// The settings travel where a tone setting travels (recipe code, Sync color,
// the settings snapshot that history, projects and batch jobs copy), the
// hint appears when the estimate says so and stays away once dismissed or
// used, and the page's sliced sample equals the adapter's own.

import assert from 'node:assert/strict';

const { encodeRecipe, decodeRecipe, RECIPE_KEYS } = await import('./recipes.js');
const { pickStudioColors, STUDIO_COLOR_KEYS } = await import('./studioSettings.js');
const { deepCopySanitizedSettings } = await import('./settingsSnapshot.js');
const { createDrcIdleQueue, createDrcSampler, drcHintWanted, drcAutoSettings, drcPlaneOf, drcHintGain } = await import('./dynamicRangeHint.js');
const drc = await import('../pipeline/dynamicRange.js');

// Timers can fire before a full-resolution swap, after a change of photo,
// or after a second conversion of the very same File.
{
  const state = { loadedFile: {}, provisional: null };
  let time = 0, ran = 0, timer = null, waiting = null;
  const queue = createDrcIdleQueue(state, {
    now: () => time,
    setTimer: (fn, ms) => (timer = { fn, ms }),
    cancelTimer: t => { if (t === timer) timer = null; },
    idle: fn => { waiting = fn; }
  });
  const count = () => { ran++; };
  const run = () => { timer.fn(); waiting(); };
  queue(count);
  assert.equal(timer.ms, 1200);
  timer.fn();
  const stale = waiting;
  queue(count);
  stale();
  assert.equal(ran, 0);
  state.loadedFile = {};
  run();
  assert.equal(ran, 0);
  queue(count);
  run();
  assert.equal(ran, 1);

  state.provisional = { swapped: false };
  queue(count);
  time += 750;
  queue(count);
  assert.equal(timer, null, 'no background work on a temporary RAW');
  state.provisional.swapped = true;
  queue(count);
  assert.equal(timer.ms, 450, 'the automatic preview already waited 750 ms');
  run();
  assert.equal(ran, 1, 'swapping the base is not sufficient for analysis');
  state.provisional = null;
  run();
  assert.equal(ran, 2);

  state.provisional = { swapped: false };
  queue(count);
  time += 2300;
  state.provisional.swapped = true;
  queue((current, tries) => {
    assert.equal(current(), true);
    if (!tries) return false;
    return count();
  });
  assert.equal(timer.ms, 120);
  state.provisional = null;
  run();
  assert.equal(timer.ms, 1200, 'retry a busy editor after the usual pause');
  run();
  assert.equal(ran, 3);
}


const DRC = { drcAmount: 45, drcDetail: 30, drcShadows: 70, drcHighlights: 55, drcLocalContrast: 20, drcSaturation: 80 };

{
  // Recipe code: the six controls round-trip; the hint's dismissal is the
  // photo's own and is not part of a recipe.
  for (const key of drc.DRC_KEYS) assert.ok(RECIPE_KEYS.includes(key), `recipe carries ${key}`);
  assert.ok(!RECIPE_KEYS.includes('drcHintDismissed'));
  const decoded = decodeRecipe(encodeRecipe({ filmType: 'color', ...DRC, drcHintDismissed: true }));
  for (const [key, value] of Object.entries(DRC)) assert.equal(decoded.settings[key], value, key);
  assert.equal(decoded.settings.drcHintDismissed, undefined);
  // The schema only appends: the expired keys keep their packed indices.
  assert.ok(RECIPE_KEYS.indexOf('drcAmount') > RECIPE_KEYS.indexOf('expiredLocalContrast'));
}

{
  // Sync color copies them (a tone setting, unlike focus recovery).
  for (const key of drc.DRC_KEYS) assert.ok(STUDIO_COLOR_KEYS.includes(key), `Sync color carries ${key}`);
  assert.ok(!STUDIO_COLOR_KEYS.includes('drcHintDismissed'));
  assert.ok(!STUDIO_COLOR_KEYS.includes('focusRecovery'));
  const picked = pickStudioColors({ ...DRC, drcHintDismissed: true, focusRecovery: 40 });
  for (const [key, value] of Object.entries(DRC)) assert.equal(picked[key], value);
  assert.equal(picked.drcHintDismissed, undefined);
}

{
  // The snapshot (history, projects, batch jobs) keeps all seven; an older
  // settings object reads as off.
  const minimal = {
    filmBase: {}, lensCorrection: { params: {}, modes: {} }, dustRemoval: {}, repairStrokes: [],
    curvePoints: { r: [], g: [], b: [] }, curves: { r: [], g: [], b: [] }
  };
  const copy = deepCopySanitizedSettings({ ...minimal, ...DRC, drcHintDismissed: true });
  for (const [key, value] of Object.entries(DRC)) assert.equal(copy[key], value);
  assert.equal(copy.drcHintDismissed, true);
  const old = deepCopySanitizedSettings(minimal);
  assert.equal(old.drcAmount, 0);
  assert.equal(old.drcDetail, 50);
  assert.equal(old.drcHintDismissed, false);
}

{
  // main.js lists them where the editor snapshots, sanitises, restores and
  // resets its state, so Undo, saved projects and Reset all carry them.
  const main = studioSource('settingsValidation');
  const snapshotKeys = main.slice(main.indexOf('const SNAPSHOT_SCALAR_KEYS = ['), main.indexOf('];', main.indexOf('const SNAPSHOT_SCALAR_KEYS = [')));
  for (const key of [...drc.DRC_KEYS, 'drcHintDismissed']) {
    assert.ok(snapshotKeys.includes(`'${key}'`), `undo snapshots ${key}`);
    assert.ok(main.includes(`${key}: Math.round(sanitizeNumeric(source.${key}`) || key === 'drcHintDismissed', `sanitizeSettings reads ${key}`);
  }
  assert.ok(main.includes('drcHintDismissed: Boolean(source === state ? state.drcHintDismissed : source.drcHintDismissed)'));
  // The GPU preview draws it once the photo's map for these settings is solved.
  assert.ok(/Number\(settings\.drcAmount\) > 0 && !gpuDrcInputs\(settings, mode, params, analysis\)\) return false;/.test(main));
  assert.ok(main.includes('return { mode, params, plan, engine, width: prepared.width, height: prepared.height, drc };'));
}

{
  // The hint: offered when Auto would bring back enough (its measured
  // benefit), never when the photo already uses it or it was dismissed there.
  const estimate = { benefit: drc.DRC_HINT_THRESHOLD + 0.01, ends: { dark: { detail: 0.2 }, bright: { detail: 3 } }, suggested: { ...drc.DRC_DEFAULTS, drcAmount: 30 } };
  assert.equal(drcHintWanted({ drcAmount: 0, drcHintDismissed: false }, estimate), true);
  assert.equal(drcHintWanted({ drcAmount: 0, drcHintDismissed: false }, { benefit: drc.DRC_HINT_THRESHOLD - 0.001 }), false);
  assert.equal(drcHintWanted({ drcAmount: 0, drcHintDismissed: true }, estimate), false);
  assert.equal(drcHintWanted({ drcAmount: 20, drcHintDismissed: false }, estimate), false);
  assert.equal(drcHintWanted({ drcAmount: 0 }, null), false);
  assert.deepEqual(drcAutoSettings(estimate), estimate.suggested);
  assert.equal(drcAutoSettings(null), null);
  assert.equal(drcAutoSettings({ benefit: 0, suggested: null }), null, 'nothing that helps: Auto leaves it off');
  // The hint says what the user gains: the end whose detail comes back.
  assert.equal(drcHintGain(estimate), 'bright');
  assert.equal(drcHintGain({ ends: { dark: { detail: 4 }, bright: { detail: 0.5 } } }), 'dark');
  assert.equal(drcHintGain({ ends: { dark: { detail: 2 }, bright: { detail: 1.5 } } }), 'both');
}

{
  // The page's sample, made in slices from an 8-bit or 16-bit frame, equals
  // the adapter's own (sampleDrcInput of the 16-bit plane it converts).
  const width = 900; const height = 600;
  const data16 = new Uint16Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data16[i * 4] = (i * 37) % 65536; data16[i * 4 + 1] = (i * 101) % 65536; data16[i * 4 + 2] = (i * 7) % 65536; data16[i * 4 + 3] = 65535;
  }
  const frame16 = { width, height, data: new Uint8ClampedArray(width * height * 4), __image16: { width, height, data: data16 } };
  let clock = 0;
  const ready = [];
  const sampler = createDrcSampler({ now: () => (clock += 3), yieldTask: async () => {}, sliceMs: 8, onReady: (f) => ready.push(f) });
  assert.equal(sampler.sampleFor(frame16), null, 'not ready at first');
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let k = 0; k < 50 && !sampler.has(frame16); k++) await new Promise((resolve) => setTimeout(resolve, 0));
  const sample = sampler.sampleFor(frame16);
  assert.ok(sample && typeof sample.key === 'string', 'the sample is made');
  assert.deepEqual(ready, [frame16]);
  const own = drc.sampleDrcInput(data16, width, height);
  assert.ok(Buffer.from(sample.rgb.buffer).equals(Buffer.from(own.rgb.buffer)), 'page sample = adapter sample');
  // An 8-bit frame is read as its x257 promotion.
  const data8 = new Uint8ClampedArray(width * height * 4).map((_, i) => (i * 13) % 256);
  const plane = drcPlaneOf({ width, height, data: data8 });
  assert.equal(plane.scale, 257);
}

console.log('dynamic range editor tests passed');
