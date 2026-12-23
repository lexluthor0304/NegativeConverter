import assert from 'node:assert/strict';

// Hold the first lazy preset request across a real photo change. Loading a
// table for the previous frame must never alter the new frame's adjustments.
export async function checkPresetSwitch(page, origin, scan) {
  await page.goto(origin + '/?lang=en');
  await page.waitForSelector('#studioImportAutoCrop', { state: 'attached' });
  await page.evaluate(() => {
    for (const id of ['studioImportAutoCrop', 'importFilmTypeAuto']) {
      const input = document.getElementById(id);
      if (input.checked) input.click();
    }
  });
  await page.setInputFiles('#fileInput', [1, 2].map(index => ({
    name: 'switch-' + index + '.tif', mimeType: 'image/tiff', buffer: Buffer.from(scan)
  })));
  const ready = async index => {
    await page.waitForSelector('body.studio-ready:not([data-studio-busy]) .file-list-item.active .file-list-name[data-index="' +
      index + '"]', { state: 'attached', timeout: 30000 });
    await page.waitForFunction(() => !window.__ncAnalysis.converting());
  };
  const controls = () => page.evaluate(() => Object.fromEntries(
    ['filmPreset', 'coreEnhancedProfile', 'coreSaturation', 'coreShadows', 'coreFade', 'coreWhites']
      .map(id => [id, document.getElementById(id).value])));
  const choose = value => page.evaluate(value => {
    const select = document.getElementById('filmPreset');
    select.value = value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);

  await ready(0);
  const pattern = /\/FilmPresets\.js(?:\?.*)?$/;
  const { promise: held, resolve: release } = Promise.withResolvers();
  await page.route(pattern, async route => { await held; await route.continue(); }, { times: 1 });
  let before;
  try {
    const request = page.waitForRequest(pattern, { timeout: 8000 });
    await choose('frontier-lab');
    await request;
    await page.evaluate(() => document.querySelector('.file-list-name[data-index="1"]').click());
    await ready(1);
    before = await controls();
    assert.equal(before.filmPreset, 'none');
  } finally {
    release();
  }
  // Wait for the exact same module promise and all its earlier subscribers.
  await page.evaluate(async () => {
    const { loadFilmPresets } = await import('/src/silvercore/engine/filmPresetsLoader.js');
    await loadFilmPresets();
  });
  await ready(1);
  assert.deepEqual(await controls(), before, 'late film preset edited a different photo');
  await choose('frontier-lab');
  // A print takes a part of the preset's own strength (printLooks.js presetOnPrint).
  await page.waitForFunction(saturation => document.getElementById('coreSaturation').value !== saturation, before.coreSaturation);
  await ready(1);
  const applied = await controls();
  assert.ok(Number(applied.coreSaturation) > Number(before.coreSaturation) && Number(applied.coreSaturation) < 125, 'the preset, as strong as a print takes it');
  assert.equal(applied.filmPreset, 'frontier-lab');
  await page.evaluate(() => document.getElementById('undoBtn').click());
  await page.waitForFunction(() => document.getElementById('filmPreset').value === 'none');
  await ready(1);
  assert.deepEqual(await controls(), before, 'undo must restore the entire recipe');
  console.log('Preset selection: blocked stale import, applied the current recipe, undo restored the original');
}
