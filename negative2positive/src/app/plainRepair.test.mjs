// A copy that may offer no generative model (the China mainland App Store) repairs brush strokes
// with the fill dust removal has always had. The app's own functions run here with that fill on
// the real OpenCV, and with a model loader that fails the test when it is asked.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

globalThis.ImageData ||= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
const { createPlainRepairSession, withholdAiRepair } = await import('./plainRepair.js');
const { createAiModelLoader } = await import('./aiModelLoading.js');
const { createDustWorkerClient } = await import('./dustWorkerClient.js');
const { createDustWorkerProcessor } = await import('../workers/dustWorkerProcessor.js');
const { inpaintMasked } = await import('../silvercore/engine/DustRemoval.js');
const { inpaintWithModel, FEATHER } = await import('../inference/aiInpaint.js');
globalThis.cv = await createRequire(import.meta.url)('@techstark/opencv-js');

const workers = [];
const openSession = () => createPlainRepairSession({ client: createDustWorkerClient({ workerFactory: () => {
  const processor = createDustWorkerProcessor();
  const worker = {
    requests: 0, stopped: false,
    postMessage(message, transfers) {
      this.requests++;
      processor(structuredClone(message, { transfer: transfers })).then(
        ({ payload, transfers: back }) => this.onmessage?.({ data: structuredClone(payload, { transfer: back }) }),
        error => this.onmessage?.({ data: { id: message.id, error: String(error?.message || error) } }));
    },
    terminate() { this.stopped = true; }
  };
  workers.push(worker);
  return worker;
} }) });

// A 16-bit frame whose tone runs evenly, so what belongs under a stroke is known.
const width = 1400, height = 760;
const tone = (x, y, channel) => 9000 + channel * 4000 + x * 22 + y * 17;
function frame() {
  const plane = new Uint16Array(width * height * 4);
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at += 4) {
    for (let channel = 0; channel < 3; channel++) plane[at + channel] = tone(x, y, channel);
    plane[at + 3] = 65535;
  }
  return Object.assign(new ImageData(Uint8ClampedArray.from(plane, value => value >>> 8), width, height), { __image16: { width, height, data: plane } });
}
// A speck, a scratch longer than a tile, and a painted patch: each goes to the fill another way.
const mask = new Uint8Array(width * height);
const mark = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) mask.fill(1, y * width + x0, y * width + x1); };
mark(60, 60, 72, 70);
mark(300, 200, 1290, 206);
const patchTop = 400;
mark(200, patchTop, 760, 470);
const bounds = { x: 60, y: 60, width: 1230, height: 410 };
const scratched = frame();
for (let pixel = 0; pixel < mask.length; pixel++) {
  if (!mask[pixel]) continue;
  scratched.data.fill(255, pixel * 4, pixel * 4 + 3);
  scratched.__image16.data.fill(65535, pixel * 4, pixel * 4 + 3);
}
const beside = (x, y, reach) => {
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[ny * width + nx]) return true;
  }
  return false;
};

// A diff of two planes this size takes minutes, so they are compared as bytes.
const bytes = ({ __image16: { data } }) => Buffer.from(data.buffer, data.byteOffset, data.byteLength);
const sameAsRepaired = (image, message) => assert.ok(bytes(image).equals(bytes(repaired)), message);

const session = openSession();
const { imageData: repaired } = await inpaintWithModel(scratched, mask, session.run);
{
  const ordinary = inpaintMasked(scratched, mask, 3);
  let worst = 0, apart = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4;
    for (let channel = 0; channel < 3; channel++) {
      const value = repaired.__image16.data[at + channel];
      if (mask[y * width + x]) {
        // The ordinary fill smooths a patch this wide, so only the thin marks are held to the tone.
        if (y < patchTop) worst = Math.max(worst, Math.abs(value - tone(x, y, channel)));
        apart = Math.max(apart, Math.abs(repaired.data[at + channel] - ordinary.data[at + channel]));
      } else if (!beside(x, y, FEATHER)) {
        assert.equal(value, scratched.__image16.data[at + channel], `16-bit pixel ${x},${y} is beside every stroke`);
        assert.equal(repaired.data[at + channel], scratched.data[at + channel]);
      } else assert.ok(Math.abs(value - scratched.__image16.data[at + channel]) <= 257, 'the edge of a stroke meets the picture');
    }
    assert.equal(repaired.__image16.data[at + 3], 65535);
  }
  assert.ok(worst < 1000, `the picture goes on under a speck and a scratch: off by ${worst} of 65535 at most`);
  assert.ok(apart <= 3, `as dust removal fills the same marks: ${apart} of 255 apart at most`);
}

// What is under the mask never shows through: the fill is the same whatever was painted over.
{
  const other = frame();
  for (let pixel = 0; pixel < mask.length; pixel++) if (mask[pixel]) { other.data.fill(0, pixel * 4, pixel * 4 + 3); other.__image16.data.fill(0, pixel * 4, pixel * 4 + 3); }
  const { imageData } = await inpaintWithModel(other, mask, session.run);
  sameAsRepaired(imageData, 'the fill does not depend on what was painted over');
}
// One tile by itself: full precision beside the mask, a picture under it.
{
  const size = 96, plane = size * size, image = new Float32Array(plane * 3), hole = new Float32Array(plane);
  for (let i = 0; i < image.length; i++) image[i] = 0.3 + 0.4 * ((i * 7919) % 1013) / 1013;
  for (let y = 40; y < 56; y++) hole.fill(1, y * size + 30, y * size + 60);
  const given = Float32Array.from(image), filled = await session.run(image, hole, size);
  assert.equal(filled.length, plane * 3);
  assert.deepEqual(image, given, 'the tile it was given is left alone');
  let under = 0;
  for (let i = 0; i < filled.length; i++) {
    if (!hole[i % plane]) { if (filled[i] !== given[i]) assert.fail(`value ${i} beside the mask`); continue; }
    assert.ok(filled[i] >= 0.29 && filled[i] <= 0.71, 'made of what is around it');
    if (filled[i] !== given[i]) under++;
  }
  assert.ok(under > 1000);
}
assert.equal(workers.length, 1, 'one worker for the whole session');
await session.release();
assert.equal(workers[0].stopped, true);

// ---- main.js: every way to a model ends at this session ----
const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8');
function functionSource(name) {
  const start = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source)?.index;
  assert.notEqual(start, undefined, `${name} exists in main.js`);
  return source.slice(start, source.indexOf('\n    }', start) + 6);
}
const named = ['performAiRepairModelLoad', 'aiRepairLoadArgs', 'settleAiRepairModel', 'loadAiRepairForExport', 'inpaintManualBrush', 'inpaintForCommit',
  'aiRepairReady', 'ensureAiRepairPreload', 'aiBrushTakesStroke', 'updateAiRepairUI', 'releaseAiRepairSession', 'countAiRepairRun', 'assertRepairCurrent'];
function studio() {
  const elements = new Map(), asked = [], said = new Set();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { dataset: {}, words: '', checked: false, toggleAttribute() {},
      get textContent() { return this.words; }, set textContent(text) { this.words = text; said.add(text); } });
    return elements.get(id);
  };
  const c = vm.createContext({
    console: { warn() {}, error() {} }, File: globalThis.File, DOMException, performance, setTimeout, Uint8Array,
    document: { getElementById: element }, studioWorkspace: null, currentLang: 'zh', aiRepairLoadWatcher: null, aiRepairRunsInFlight: 0, pendingBrushRepairs: 0,
    DEFAULT_MODEL_URL: '/models/migan_pipeline_v2.onnx',
    aiRepair: { withheld: true, status: 'idle', provider: '', run: null, source: '', sourceRef: null, prefer: '', released: false, error: '', percent: 0, tiles: 0, ms: 0, revision: 0 },
    state: { repairStrokes: [{}], dustRemoval: { ai: false, enabled: false, processing: false }, conversionSourceImageData: null },
    defaultInferencePreference: () => 'webgpu', webKitGpuInferenceAllowed: () => true, noteAiRepairUsed() {}, hasFrameRepairs: () => false, scheduleDustDetection() {},
    fetchModelBytes: () => assert.fail('no model is read'), createInpaintSessionInWorker: () => assert.fail('no model is run'),
    createPlainRepairSession: openSession, inpaintWithModel, inpaintDustOffMainThread: async () => 'ordinary dust removal',
    baseSizeSource: () => null, localExposureGeometryFor: () => ({}), buildRepairMask: () => ({ mask, bounds }),
    updateAiBrushControls() {}, updateDustStatusUI() {}, retouchTabSelected: () => true, sentences: parts => parts.join(' '), inpaintBackends: () => ({ webgpu: true }),
    getLocalizedText: (key) => `[${key}]`, getInterpolatedText: (key) => `[${key}]`, showToast: text => asked.push(text),
  });
  vm.runInContext(named.map(functionSource).join('\n'), c);
  c.loadAiRepairModel = createAiModelLoader(c.performAiRepairModelLoad, c.DEFAULT_MODEL_URL);
  return { c, element, asked, said };
}
{
  const { c, element, asked, said } = studio();
  // The Retouch tab, then a stroke.
  c.ensureAiRepairPreload();
  sameAsRepaired(await c.inpaintManualBrush(scratched), 'a stroke');
  assert.equal(c.aiRepair.status, 'ready');
  // Released while idle or hidden, and back for the export, which names no model on its overlay.
  const revision = c.aiRepair.revision;
  assert.equal(await c.releaseAiRepairSession(), true);
  assert.equal(workers.at(-1).stopped, true);
  await c.loadAiRepairForExport(() => assert.fail('the export speaks of a model'));
  assert.equal(c.aiRepair.status, 'ready');
  assert.equal(c.aiRepair.revision, revision, 'the repairs made before the release still hold');
  // An export taken up again that was started with the model, before the app knew its store.
  for (const status of ['ready', 'error', 'idle']) {
    c.aiRepair.status = status;
    assert.equal(await c.inpaintForCommit(scratched, mask, () => true, null, { ai: true, requireAi: true }), 'ordinary dust removal');
  }
  await c.loadAiRepairForExport(null);
  // A fill that failed is said in plain words. The next stroke tries again, and so does an export.
  element('aiBrushEnabled').checked = true;
  const fails = async () => {
    c.aiRepair.run = async () => { throw new Error('Dust worker crashed'); };
    await assert.rejects(c.inpaintManualBrush(scratched), /Dust worker crashed/);
    assert.equal(c.aiRepair.status, 'error');
    assert.equal(element('aiBrushStatus').textContent, '[repairToolsMissing]');
  };
  await fails();
  assert.equal(c.aiBrushTakesStroke(), true);
  assert.deepEqual(asked, []);
  sameAsRepaired(await c.inpaintManualBrush(scratched), 'the stroke after a failed one');
  await fails();
  await c.loadAiRepairForExport(null);
  assert.equal(c.aiRepair.status, 'ready');
  sameAsRepaired(await c.inpaintManualBrush(scratched), 'the export after a failed stroke');
  // Whatever state the session went through, the page named no model.
  assert.deepEqual([...said].sort(), ['', '[dustAiStatusRunning]', '[repairToolsMissing]']);
  await c.releaseAiRepairSession();
}
// With a model a failed load still refuses the stroke and gives the reason.
{
  const { c, asked } = studio();
  Object.assign(c.aiRepair, { withheld: false, status: 'error', error: 'offline' });
  assert.equal(c.aiBrushTakesStroke(), false);
  assert.deepEqual(asked, ['[dustAiStatusError]']);
}

// ---- the page ----
const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const drawer = html.slice(html.indexOf('id="studioAiModel"'), html.indexOf('</details>', html.indexOf('id="studioAiModel"')));
const controls = drawer.slice(drawer.indexOf('id="aiModelControls"'), drawer.indexOf('<div class="slider-control">'));
for (const id of ['dustAiEnabled', 'dustAiStatus', 'dustAiLoadBtn', 'dustAiModelInput']) assert.ok(controls.includes(`id="${id}"`), `${id} goes with the model`);
assert.ok(drawer.includes('id="dustMaxSize"') && !controls.includes('dustMaxSize'), 'the size of a speck stays');
{
  const model = { hidden: false }, summary = { dataset: { i18n: 'aiModelOptions' } }, link = { hidden: false };
  withholdAiRepair({
    getElementById: id => ({ aiModelControls: model })[id],
    querySelector: selector => (selector === '#studioAiModel > summary' ? summary : null),
    querySelectorAll: selector => { assert.equal(selector, '.studio-discovery a[href$="ai-film-photo-repair.html"]'); return [link]; }
  });
  assert.ok(model.hidden && link.hidden);
  const { i18n } = await import('./i18n.js');
  for (const [language, texts] of Object.entries(i18n)) {
    assert.ok(texts[summary.dataset.i18n] && !/AI/.test(texts[summary.dataset.i18n]), `the drawer's name in ${language}`);
    assert.ok(!/AI/.test(texts.repairToolsMissing), language);
  }
}
console.log('plainRepair tests passed');
