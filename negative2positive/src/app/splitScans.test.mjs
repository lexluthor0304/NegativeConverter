// "Split into photos" (multiShotControls.js splitScans): a photo for each picture of a scan that
// shows several, as recipes, and all of it taken back by the note.
import assert from 'node:assert/strict';
import { createDom } from './testDom.mjs';
import { createMultiShotControls } from './multiShotControls.js';
import { frameOfPicture } from '../analysis/pictureCuts.js';
import { rememberImageDimensions } from '../codecs/imageDimensions.js';
import { pinRawColour, rawColourOf, forgetRawColours } from '../codecs/rawColour.js';
import { createImportDefaults } from './importDefaults.js';

const SIZE = { width: 3000, height: 800 };
const picture = (left, clear = [215, 150, 95]) => ({ corners: [[left, .25], [left + .28, .25], [left + .28, .75], [left, .75]].map(([x, y]) => ({ x, y })), clear });
const strip = [picture(.04), picture(.35), picture(.66)];
const plane = (width = SIZE.width, height = SIZE.height) => ({ width, height, data: new Uint8ClampedArray(0) });
const scanFile = name => new File([name], name, { lastModified: 1700000000000 });

function studio({ scans, decode = async () => plane(), detect = async () => null, fail = null } = {}) {
  const dom = createDom(), toasts = dom.make('div', { id: 'toastContainer' });
  for (const id of ['batchProgressCancel', 'batchProgressFill', 'batchProgressText', 'batchProgressCurrent']) dom.document.body.append(dom.make('div', { id }));
  dom.document.body.append(toasts);
  const restore = dom.install({ requestAnimationFrame: run => { run(); return 1; } });
  const f = { dom, restore, toasts, state: { fileQueue: scans, cropping: false }, open: scans[0], log: [], alerts: [], decoded: [], rolls: [], panel: false, saved: 0 };
  Object.assign(f, createMultiShotControls({
    state: f.state, mobileRecovery: false, getLanguage: () => 'en',
    getLocalizedText: (key, text) => text, getInterpolatedText: (key, values, text) => text,
    loadFileToImageData: async (file, options) => { f.decoded.push([file.name, Boolean(options.halfSize)]); return decode(file, options); },
    runImportDetections: async image => ({ image, detection: { result: await detect(image) } }),
    addFilesToQueue: files => { if (fail) throw fail; const items = files.map(file => ({ file, selected: true, settings: null })); f.state.fileQueue.push(...items); return items; },
    lowMemoryPhotoDevice: () => false, fieldTransferOf: file => (/\.nef$/.test(file.name) ? 'rec709' : 'srgb'), queueItemHash: async () => 'a'.repeat(64),
    isDesktopBatchExportLocked: () => false, getStudioWorkspace: () => ({ sync() {} }), showBatchProgress: shown => { f.panel = shown; },
    persistCurrentFileSettings() {}, appAlert: async text => f.alerts.push(text), scheduleAutomaticRollImport: items => f.rolls.push(items.length),
    switchToFile: async index => { f.open = f.state.fileQueue[index]; f.log.push(`open ${f.open.file.name}`); }, setScanBusy() {},
    leaveOut: (items, out = true) => { for (const item of items) item.leftOut = out; }, getCurrentQueueItem: () => f.open,
    removeQueueItems: async (items, next) => { await f.switchTo(next); f.state.fileQueue = f.state.fileQueue.filter(item => !items.includes(item)); return true; },
    scheduleProjectRecovery: () => { f.saved++; }
  }));
  f.switchTo = async item => { f.open = item; };
  f.note = () => toasts.children.at(-1);
  return f;
}
const read = (name, settings) => { const file = scanFile(name); rememberImageDimensions(file, plane()); return { file, settings: { filmTypeSource: 'auto', ...settings } }; };

// ---- A strip that was read is cut where its pictures are, without decoding it again ----
{
  forgetRawColours();
  const one = read('roll-1.nef', { autoFrameMeta: { pictures: strip }, filmTypeSource: 'manual', filmType: 'bw' }), single = read('photo.jpg', { autoFrameMeta: { method: 'contour' } });
  pinRawColour(one.file, 'camera');
  const f = studio({ scans: [single, one] });
  f.open = single;
  const photos = await f.splitScans([single, one]);
  assert.deepEqual(photos.map(({ file }) => file.name), ['roll-1-1.png', 'roll-1-2.png', 'roll-1-3.png']);
  assert.deepEqual(f.decoded, [['photo.jpg', true]], 'only the scan whose pictures are not known is looked at');
  assert.deepEqual(photos.map(({ scanCell }) => [scanCell.index, scanCell.count, scanCell.trim, scanCell.virtual, scanCell.parent.name]), [1, 2, 3].map(n => [n, 3, 0, true, 'roll-1.nef']));
  // Its box holds the film around it, and its frame leads back to the picture on the scan.
  for (const [at, { scanCell: { rect, picture: { corners } } }] of photos.entries()) {
    assert.ok(rect.width > .28 * SIZE.width && rect.height > .5 * SIZE.height);
    const { angle, cropRegion } = frameOfPicture(corners, rect);
    assert.deepEqual([angle, Math.abs(rect.left + cropRegion.left - strip[at].corners[0].x * SIZE.width) <= 1, Math.abs(cropRegion.width - .28 * SIZE.width) <= 2], [0, true, true]);
  }
  // LibRaw's levels as the cut holds them; the film a person said it is; the primaries of the scan.
  assert.ok(photos[0].scanCell.picture.clear.every((value, c) => value > strip[0].clear[c]), 'rec709 is not sRGB');
  assert.deepEqual([photos[0].filmTypeOverride.filmType, rawColourOf(photos[0].file)], ['bw', 'camera']);
  // The scan is left out, the photo beside it is not; three photos are a roll of their own.
  assert.deepEqual([one.leftOut, single.leftOut, f.rolls, f.open], [true, undefined, [3], photos[0]]);
  assert.deepEqual([f.panel, f.dom.document.body.dataset.studioBusy], [false, undefined]);
  // Undo, on the note.
  assert.match(f.note().textContent, /3 pictures cut from 1 scan/);
  f.note().querySelector('.toast-action').fire('click');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual([f.state.fileQueue, f.open, one.leftOut, f.saved], [[single, one], single, false, 1]);
  f.restore();
}

// ---- A scan nobody read is looked at; one that is a single picture stays as it is ----
{
  const unread = { file: scanFile('new.jpg'), settings: null }, other = { file: scanFile('other.jpg'), settings: null };
  let looked = 0;
  const f = studio({ scans: [unread, other], decode: async (file, { halfSize }) => (halfSize ? { ...plane(1500, 400), __fullSize: SIZE } : plane()), detect: async () => (looked++ ? null : { pictures: strip.slice(0, 2) }) });
  const photos = await f.splitScans([unread, other]);
  assert.equal(photos.length, 2);
  assert.ok(photos[1].scanCell.rect.left > 900, 'in pixels of the whole scan, not of the half decode it was seen on');
  assert.equal(photos[0].filmTypeOverride, undefined, 'its film is read like any other photo\'s');
  assert.deepEqual([unread.leftOut, other.leftOut, f.rolls], [true, undefined, []], 'two photos are no roll');
  f.restore();
}

// ---- Nothing to split, a failure, nothing asked ----
{
  const f = studio({ scans: [{ file: scanFile('a.jpg'), settings: null }] });
  assert.equal(await f.splitScans([]), undefined);
  assert.equal(await f.splitScans(f.state.fileQueue), undefined);
  assert.match(f.note().textContent, /nothing was split/);
  assert.equal(f.state.fileQueue.length, 1);
  f.restore();
  const g = studio({ scans: [{ file: scanFile('b.jpg'), settings: null }], decode: async () => { throw new Error('unreadable'); } }), said = console.error;
  console.error = () => {};
  try { assert.equal(await g.splitScans(g.state.fileQueue), undefined); } finally { console.error = said; }
  assert.deepEqual([g.alerts.length, g.panel, g.dom.document.body.dataset.studioBusy], [1, false, undefined]);
  g.restore();
}

// ---- The recipe a cut photo starts with: turned and cropped to its picture, over its own film ----
{
  const state = { autoFrame: { onImport: true, rotate180Default: false }, importFilmTypeAuto: false, filmType: 'color', positiveMode: 'correct', coreColorModel: 'print', dustRemoval: {}, coreBorderBuffer: 10 };
  const { createDefaultSettings } = createImportDefaults({ state, createPerfTrace: () => ({ mark() {}, end() {} }), getImageDataPixelCount: image => image.width * image.height,
    autoDetectFilmBase: () => ({ r: 1, g: 2, b: 3 }), applyShotMetadata() {}, shotMetadataFor: () => null, startsColorCorrected: () => false });
  const image = { width: 1200, height: 800, data: new Uint8ClampedArray(1200 * 800 * 4).fill(120) };
  const cell = { picture: { corners: [[.2, .2], [.8, .2], [.8, .8], [.2, .8]].map(([x, y]) => ({ x, y })), clear: [215, 150, 95] } };
  const settings = createDefaultSettings(image, { file: scanFile('x-1.png'), scanCell: cell });
  assert.deepEqual([settings.rotationAngle, settings.cropRegion], [0, { left: 240, top: 160, width: 720, height: 480 }]);
  assert.deepEqual([settings.autoFrameMeta.method, settings.autoFrameMeta.appliedMode, settings.autoFrameMeta.imageArea], ['scan-cell', 'crop', cell.picture.corners]);
  assert.deepEqual([settings.filmBase.r, settings.filmBase.method, settings.filmBase.bare], [215, 'rebate', true]);
  // With the crop at import off the film stays around it, and the colours are read in the picture all the same.
  state.autoFrame.onImport = false;
  const whole = createDefaultSettings(image, { file: scanFile('x-1.png'), scanCell: cell });
  assert.deepEqual([whole.cropRegion, whole.autoFrameMeta.appliedMode, whole.autoFrameMeta.imageArea], [null, 'none', cell.picture.corners]);
  // A cell of a grid is all picture.
  state.autoFrame.onImport = true;
  const all = createDefaultSettings(image, { file: scanFile('y-1.png'), scanCell: { rect: {} } });
  assert.deepEqual([all.cropRegion, all.autoFrameMeta.imageArea, all.filmBase.r], [null, null, 1]);
}
console.log('splitScans: cut where they lie, the scan left out, taken back by the note, and the first recipe of a cut photo');
process.exit(0); // the notes' clocks still run
