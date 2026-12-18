import assert from 'node:assert/strict';
import { createWhiteBalanceSession } from './whiteBalanceSession.js';
import { createFrameDevelopment } from './frameDevelopment.js';

const source = { width: 64, height: 64 };
const noop = () => {};
const { frameWantsAutoWhiteBalance } = createFrameDevelopment({
  source: {}, recipe: {}, geometry: {}, analysis: {}, repair: {},
  conversion: { usesSilverCoreConversion: () => true }
});

function fixture() {
  const held = Promise.withResolvers();
  const state = {
    loadedBaseImageData: source, autoFrame: { lastDiagnostics: null }, coreColorModel: 'standard',
    filmType: 'color', rotationAngle: 0, mirrored: false, expiredEnabled: false,
    wbUserOverride: false, grayPointSampled: false, wbSemanticApplied: false,
    wbR: 1.15, wbG: 1, wbB: .88, wbAutoConfidence: 'high'
  };
  const settings = { ...state };
  const events = [];
  let current = true;
  const session = createWhiteBalanceSession({
    state, frameWantsAutoWhiteBalance,
    samples: { baseSizeSource: () => source, analysisRegionSample: () => ({}), getColorAnalysisSample: () => null },
    history: { getCropDetection: () => null, undoStack: [], redoStack: [] },
    geometry: {
      effectiveGeometryAngle: angle => angle, sameCropRect: () => true, provisionalUnits: () => false,
      lensSignatureOf: lens => lens?.enabled ? lens.params.focal : null,
      resolvePendingFrameEdits: async item => item.settings,
      renderGeometryChain: async base => base,
      applyLensCorrectionWithSettings: async (pixels, recipe) => {
        events.push(['lens', recipe.lensCorrection.params.focal]);
        return pixels;
      }
    },
    conversion: {
      convertFromCurrentSource: async () => { events.push('started'); return held.promise; },
      convertFrameOffMainThread: async () => { events.push('off-state'); return held.promise; },
      buildRouterSettings: value => value
    },
    editor: {
      updateWBSliders: () => events.push('sliders'), updateGrayPointGuideUI: noop, markCurrentFileDirty: noop,
      updatePreview: () => events.push('preview'), scheduleFullUpdate: () => events.push('full')
    }
  });
  // An empty sample would normally reset the previous automatic estimate.
  const blank = () => ({ ...source, data: new Uint8ClampedArray(64 * 64 * 4) });
  return { state, settings, events, session, blank, nextFrame: () => { current = false; },
    replay: () => session.restorePromotedWhiteBalance({ settings }, () => current),
    complete: () => held.resolve(blank()) };
}

{
  const f = fixture();
  const replay = f.replay();
  assert.deepEqual(f.events, ['started']);
  f.complete();
  await replay;
  assert.deepEqual(f.events, ['started', 'sliders', 'preview', 'full']);
  assert.equal(f.state.wbAutoConfidence, 'low');
  assert.equal(f.state.wbR, 1);
}
// A measurement belongs to the correction used at measurement time,
// even if the crop stayed the same when the user changed the focal length.
for (const angle of [90, 0]) {
  const f = fixture();
  f.settings.lensCorrection = { enabled: true, params: { focal: 24 } };
  f.settings.rotationAngle = angle;
  f.state.lensCorrection = { enabled: true, params: { focal: 105 } };
  f.complete();
  await f.replay();
  assert.deepEqual(f.events, [['lens', 24], 'off-state', 'sliders', 'preview', 'full']);
  assert.equal(f.state.lensCorrection.params.focal, 105);
}
{
  const f = fixture();
  const replay = f.replay();
  f.state.lensCorrection = { enabled: true, params: { focal: 35 } };
  f.complete();
  await replay;
  assert.deepEqual(f.events, ['started'], 'a new remap supersedes the pending measurement');
}
for (const patch of [
  { coreColorModel: 'neutral-axis', wbR: 1, wbB: 1, wbAutoConfidence: null },
  { wbUserOverride: true, wbR: 1.5 }, { grayPointSampled: true }, { wbSemanticApplied: true },
  { expiredEnabled: true }, { filmType: 'bw' }, { filmBase: { r: 220, g: 168, b: 98 } },
  { semanticMap: { width: 1, height: 1, labels: [3] } }, { rollFrame: { exposure: 1 } }, null
]) {
  const f = fixture();
  const replay = f.replay();
  if (patch) Object.assign(f.state, patch);
  else f.nextFrame();
  const saved = structuredClone(f.state);
  f.complete();
  await replay;
  assert.deepEqual(f.events, ['started'], 'stale WB replay for ' + JSON.stringify(patch));
  assert.deepEqual(f.state, saved);
  if (patch) {
    await f.session.maybeAutoWhiteBalance(f.blank(), f.settings);
    assert.deepEqual(f.state, saved, 'stale initial measurement for ' + JSON.stringify(patch));
  }
}
console.log('White balance: replay respects manual readings, neutral axis, changed inputs, film type and photo switch');
