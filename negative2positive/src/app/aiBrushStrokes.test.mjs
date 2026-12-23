// The AI brush paints whenever a photo is open: while the repair of the stroke
// before it runs, while a display preview stands in for the exact frame and
// while its model loads. Every stroke is kept, is repaired in the end, and
// stays marked on the photo until then. The app's own functions run here
// against a repair that ends when the test says so.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { BRUSH_FEEDBACK_STYLES, drawStrokeTrail, movedEnough, pointerSamples } from './brushFeedback.js';
import { lensSourcePoint, pointerToRepairPoint, repairStrokeRadius, repairStrokeSize, sanitizeRepairStrokes } from './repairBrush.js';
import { workingPointToBase } from '../pipeline/localExposure.js';

const source = readFileSync(new URL('./main.js', import.meta.url), 'utf8');
function functionSource(name) {
  const start = new RegExp(`^    (?:async )?function ${name}\\(`, 'm').exec(source)?.index;
  assert.notEqual(start, undefined, `${name} exists`);
  const end = source.indexOf('\n    }', start);
  return source.slice(start, end + '\n    }'.length);
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

const W = 400, H = 300;
const frame = (name, width = W, height = H) => ({ name, width, height });

function fixture() {
  const negative = frame('negative'), clean = frame('clean');
  const surface = { setPointerCapture() {}, hasPointerCapture: () => false, releasePointerCapture() {} };
  const timers = new Map(), repairs = [], overlay = [], undo = [];
  let nextTimer = 1;
  const state = {
    currentStep: 3, conversionSourceImageData: negative, processedImageData: clean, processedImageDataIsPreview: false,
    repairStrokes: [], dustRemoval: { enabled: false, ai: true, processing: false, cleanSource: null, inpaintedImageData: null, mask: null,
      showMask: false, strength: 3, revision: 0 },
  };
  const c = vm.createContext({
    state, console, Uint8Array, Math, Number, Boolean, WeakMap, DOMException,
    window: { devicePixelRatio: 1 },
    setTimeout: (run) => { timers.set(nextTimer, run); return nextTimer++; }, clearTimeout: (id) => timers.delete(id),
    document: { getElementById: (id) => (id === 'aiBrushSize' ? { value: '20' } : null) },
    aiBrushDrawing: null, aiBrushMarks: null, displayPreviewRebuild: null, dustDetectionRun: null, dustDetectionTimer: null,
    gpuObjectIds: new WeakMap(), gpuNextObjectId: 1,
    dustDetectionRevision: 0, coreReprocessToken: 1, loadGeneration: 1, dustMaskSources: new WeakMap(), aiRepair: { status: 'ready', revision: 1 },
    BRUSH_FEEDBACK_STYLES, movedEnough, pointerSamples, lensSourcePoint, pointerToRepairPoint, repairStrokeRadius, repairStrokeSize,
    sanitizeRepairStrokes, workingPointToBase,
    canPaintAiBrush: () => true, currentPhotoExact: () => true, ensureFullDecodeWithNotice: () => assert.fail('the decode is exact'),
    ensureAiRepairPreload() {}, showToast: () => assert.fail('no stroke is refused'),
    brushSurfaceRect: () => ({ left: 0, top: 0, width: 200, height: 150 }),
    localExposureGeometryFor: () => ({ baseWidth: W, baseHeight: H, rotatedWidth: W, rotatedHeight: H, rotationAngle: 0, mirrored: false, cropRegion: null }),
    brushFeedback: { begin() {}, add() {}, end() {} },
    pushUndo: () => undo.push(state.repairStrokes.length), updateAiBrushControls() {}, markCurrentFileDirty() {},
    syncDisplayOverlay: () => overlay.push(c.waitingBrushMarks().length),
    // The pass around the repair.
    updateDustStatusUI() {}, flushScheduledCoreReprocess: async () => {}, isCurrentLoad: (load) => load === c.loadGeneration,
    ensureFullResolutionReadyForExport: async () => { state.processedImageData = clean; state.processedImageDataIsPreview = false; },
    keepRestoredDust: async () => false, keepColdRestoredDust: async () => false, dustMaxParticleSizeFor: () => 40, nextDustMaskTag: () => 1,
    displayOverlaySize: () => null, adoptDustTint() {}, noteDustReplaced: () => { state.dustRemoval.revision++; }, baseSizeSource: () => negative,
    commitDustPass: async () => assert.fail('there is no dust to repair'), showDustParticleCount() {}, stampRepairResult() {},
    cancelFullUpdate() {}, updatePreview: () => c.syncDisplayOverlay(), rememberRepairMasks() {}, syncDustWorkerPin() {},
    applyProcessedImageToState: (image, { previewOnly }) => { Object.assign(state, { processedImageData: image, processedImageDataIsPreview: previewOnly }); },
    // The model: `repairs` holds each run until the test ends it.
    inpaintManualBrush: (image, ...rest) => new Promise((resolve, reject) => {
      const strokes = state.repairStrokes.length, isCurrent = rest.at(-1);
      repairs.push({ strokes, image, end: () => (isCurrent() ? resolve(frame(`repaired ${strokes}`)) : reject(new DOMException('Repair superseded', 'AbortError'))) });
    }),
  });
  vm.runInContext(['aiBrushTakesStroke', 'startAiBrush', 'moveAiBrush', 'finishAiBrush', 'captureBrushPointer', 'ensureAiBrushPlane', 'isAiBrushEnabled',
    'gpuObjectId', 'waitingBrushMarks', 'applyDustResultToState', 'getDustSource', 'hasFrameRepairs', 'scheduleDustDetection', 'runDustDetection', 'runDustDetectionPass']
    .map(functionSource).join('\n'), c);
  const event = (x, y, extra = {}) => ({ pointerId: 7, button: 0, clientX: x, clientY: y, currentTarget: surface,
    preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...extra });
  return {
    c, state, negative, clean, repairs, overlay, undo,
    marks: () => c.waitingBrushMarks().length,
    down: (x, y) => c.startAiBrush(event(x, y)), move: (x, y) => c.moveAiBrush(event(x, y)), up: () => c.finishAiBrush({ pointerId: 7 }),
    paint(x, y) { this.down(x, y); this.move(x + 10, y); this.up(); },
    // What the 300 ms after a stroke start.
    async tick() { const due = [...timers.values()]; timers.clear(); for (const run of due) run(); await settle(); },
  };
}

// Three strokes, the second and the third while the repair of the first runs.
{
  const f = fixture();
  f.paint(20, 20);
  assert.equal(f.state.repairStrokes.length, 1);
  assert.equal(f.marks(), 1, 'marked at once');
  await f.tick();
  assert.equal(f.state.dustRemoval.processing, true, 'its repair runs');
  f.paint(60, 60);
  f.paint(100, 100);
  assert.equal(f.state.repairStrokes.length, 3, 'a stroke does not wait for the one before it');
  assert.equal(f.marks(), 3);
  assert.deepEqual(f.undo, [0, 1, 2], 'each is a step of its own');
  // The first repair ends too late and lands nowhere; one pass follows, with all three.
  f.repairs[0].end();
  await settle();
  assert.equal(f.state.processedImageData, f.clean, 'a repair that misses strokes is not shown');
  assert.equal(f.marks(), 3);
  await f.tick();
  assert.deepEqual(f.repairs.map(run => run.strokes), [1, 3]);
  assert.equal(f.repairs[1].image, f.clean, 'repaired from the clean frame');
  f.repairs[1].end();
  await settle();
  assert.equal(f.state.processedImageData.name, 'repaired 3');
  assert.equal(f.marks(), 0, 'the marks go when the repair is on the photo');
  assert.equal(f.overlay.at(-1), 0);
  // The next stroke marks itself alone.
  f.paint(140, 40);
  assert.equal(f.marks(), 1);
}

// The repaired frame's display preview is still being made: the marks wait for it.
{
  const f = fixture();
  f.paint(20, 20);
  await f.tick();
  f.c.displayPreviewRebuild = {};
  f.repairs[0].end();
  await settle();
  assert.equal(f.marks(), 1, 'the screen shows the old pixels yet');
  f.c.displayPreviewRebuild = null;
  assert.equal(f.marks(), 0);
}

// A display preview stands in for the exact frame: the stroke lies where it was painted all the same.
{
  const f = fixture();
  f.state.processedImageData = frame('preview', 100, 75);
  f.state.processedImageDataIsPreview = true;
  f.paint(50, 75);
  const [stroke] = f.state.repairStrokes;
  assert.deepEqual([stroke.points[0].x, stroke.points[0].y].map(v => Math.round(v * 100)), [25, 50]);
  assert.equal(f.state.dustRemoval.cleanSource, null, 'the preview is never taken for the clean frame');
  await f.tick();
  assert.equal(f.state.dustRemoval.cleanSource, f.clean, 'the pass gets the exact one');
  assert.equal(f.repairs[0].image, f.clean);
}

// A conversion that starts under the hand keeps the stroke; another photo does not get it.
{
  const f = fixture();
  f.down(20, 20);
  f.c.coreReprocessToken++;
  f.up();
  assert.equal(f.state.repairStrokes.length, 1);
  f.down(60, 60);
  f.state.conversionSourceImageData = frame('another');
  f.up();
  assert.equal(f.state.repairStrokes.length, 1);
  assert.equal(f.marks(), 0, 'nor the marks');
  assert.ok(!Object.values(f.c.aiBrushMarks).includes(f.negative), 'and they do not hold the photo that was left');
}

// Undo puts another list in place: its marks are gone, and a new stroke does not bring them back.
{
  const f = fixture();
  f.paint(20, 20);
  f.paint(60, 60);
  f.state.repairStrokes = f.state.repairStrokes.slice(0, 1);
  assert.equal(f.marks(), 0);
  f.paint(100, 100);
  assert.equal(f.marks(), 1);
}

// A stroke as it is drawn on a canvas a quarter of its frame's size, and the dab of a tap.
{
  const calls = [];
  const context = { beginPath() {}, moveTo: (...at) => calls.push(['from', ...at]), lineTo: (...at) => calls.push(['to', ...at]), stroke: () => calls.push(['stroke']) };
  drawStrokeTrail(context, { points: [{ x: 40, y: 80 }, { x: 120, y: 160 }], radius: 20, frameWidth: 400, frameHeight: 300 }, 'red', 100, 75);
  assert.deepEqual(calls, [['from', 10, 20], ['to', 30, 40], ['stroke']]);
  assert.deepEqual([context.lineWidth, context.strokeStyle, context.lineCap], [10, 'red', 'round']);
  calls.length = 0;
  drawStrokeTrail(context, { points: [{ x: 40, y: 80 }], radius: 20, frameWidth: 400, frameHeight: 300 }, 'red', 100, 75);
  assert.equal(calls.length, 3);
  assert.ok(calls[1][1] > 10 && calls[1][1] < 10.1);
}
console.log('AI brush: strokes painted during a repair, on a preview or during a conversion are kept, repaired together and marked until then');
