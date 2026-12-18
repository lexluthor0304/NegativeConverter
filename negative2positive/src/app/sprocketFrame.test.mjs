// Standalone Node test for sprocketFrame.js - run with:
// node negative2positive/src/app/sprocketFrame.test.mjs

import assert from 'node:assert/strict';
import {
  DEFAULT_SPROCKET_EDGE_MARKINGS,
  THIRTY_FIVE_MM_SPROCKET_SPEC,
  buildDxEdgeCodeBlocks,
  composeSprocketFrame,
  composeSprocketFrameBackground,
  areSprocketFrameFontsReady,
  ensureSprocketFrameFonts,
  getSprocketFrameMetrics,
  hasSprocketFrameEnabled,
  normalizeSprocketEdgeMarkings
} from './sprocketFrame.js';

if (typeof globalThis.ImageData === 'undefined') {
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

const sourcePixels = new Uint8ClampedArray(10 * 6 * 4);
for (let y = 0; y < 6; y++) {
  for (let x = 0; x < 10; x++) {
    const i = (y * 10 + x) * 4;
    sourcePixels[i] = 20 + x * 7 + y * 3;
    sourcePixels[i + 1] = 80 + x * 5 + y * 11;
    sourcePixels[i + 2] = 140 + x * 4 + y * 3;
    sourcePixels[i + 3] = 255;
  }
}

function assertPhotoRegionMatchesSource(framedImageData, frameMetrics, sourceImageData) {
  for (let y = 0; y < sourceImageData.height; y++) {
    for (let x = 0; x < sourceImageData.width; x++) {
      const srcIndex = (y * sourceImageData.width + x) * 4;
      const dstIndex = ((y + frameMetrics.bandHeight) * framedImageData.width + frameMetrics.sideMargin + x) * 4;
      assert.deepEqual(
        Array.from(framedImageData.data.slice(dstIndex, dstIndex + 4)),
        Array.from(sourceImageData.data.slice(srcIndex, srcIndex + 4))
      );
    }
  }
}

const source = new ImageData(sourcePixels, 10, 6);
const metrics = getSprocketFrameMetrics(source.width, source.height);
const framed = composeSprocketFrame(source);

assert.equal(framed.width, metrics.outputWidth);
assert.equal(framed.height, metrics.outputHeight);

const firstPhotoPixel = ((metrics.bandHeight * framed.width) + metrics.sideMargin) * 4;
assert.deepEqual(Array.from(framed.data.slice(firstPhotoPixel, firstPhotoPixel + 4)), [20, 80, 140, 255]);
assertPhotoRegionMatchesSource(framed, metrics, source);

const frameBackground = composeSprocketFrameBackground(source);
assert.equal(frameBackground.width, metrics.outputWidth);
assert.equal(frameBackground.height, metrics.outputHeight);
assert.deepEqual(Array.from(frameBackground.data.slice(firstPhotoPixel, firstPhotoPixel + 4)), [0, 0, 0, 0]);
assert.notDeepEqual(Array.from(frameBackground.data.slice(0, 4)), [0, 0, 0, 0]);

const filmPixel = 0;
const filmPixelRgba = Array.from(framed.data.slice(filmPixel, filmPixel + 4));
assert.equal(filmPixelRgba[3], 255);
assert.ok(filmPixelRgba[0] >= 6 && filmPixelRgba[0] <= 32);
assert.ok(filmPixelRgba[1] >= 6 && filmPixelRgba[1] <= 28);
assert.ok(filmPixelRgba[2] >= 4 && filmPixelRgba[2] <= 24);
assert.ok(filmPixelRgba[0] >= filmPixelRgba[1]);
assert.ok(filmPixelRgba[1] >= filmPixelRgba[2]);
assert.notDeepEqual(filmPixelRgba, [6, 6, 6, 255]);
assert.deepEqual(
  Array.from(composeSprocketFrame(source).data.slice(filmPixel, filmPixel + 4)),
  filmPixelRgba
);

let visibleHoleLeft = metrics.startX;
for (let i = 0; i < metrics.holeCount && visibleHoleLeft + metrics.holeWidth <= 0; i++) {
  visibleHoleLeft += metrics.pitch;
}
const topHoleCenter = ((metrics.topY + Math.floor(metrics.holeHeight / 2)) * framed.width
  + visibleHoleLeft + Math.floor(metrics.holeWidth / 2)) * 4;
assert.deepEqual(Array.from(framed.data.slice(topHoleCenter, topHoleCenter + 4)), [255, 255, 255, 255]);

const opaqueHoles = composeSprocketFrame(source, { transparentHoles: false, holeColor: [240, 230, 210, 255] });
assert.deepEqual(Array.from(opaqueHoles.data.slice(topHoleCenter, topHoleCenter + 4)), [240, 230, 210, 255]);

const edgeHoleColor = composeSprocketFrame(source, { edgeMarkings: { holeColor: '#112233' } });
assert.deepEqual(Array.from(edgeHoleColor.data.slice(topHoleCenter, topHoleCenter + 4)), [17, 34, 51, 255]);

const transparentHoles = composeSprocketFrame(source, { transparentHoles: true });
assert.equal(transparentHoles.data[topHoleCenter + 3], 0);

const markedOptions = {
  edgeMarkings: {
    textEnabled: true,
    text: DEFAULT_SPROCKET_EDGE_MARKINGS.text,
    frameNumberEnabled: true,
    frameNumber: 18,
    frameNumberHole: 1,
    dxEnabled: true,
    dx1: 82,
    dx2: 3,
    overexposedSprockets: true,
    letteringColor: '#ed9c00',
    overexposureColor: '#ed9c00'
  }
};
const markedMetrics = getSprocketFrameMetrics(source.width, source.height, markedOptions);
const marked = composeSprocketFrame(source, markedOptions);
assert.equal(marked.width, markedMetrics.outputWidth);
assert.equal(marked.height, markedMetrics.outputHeight);
assert.ok(marked.height > framed.height);
assertPhotoRegionMatchesSource(marked, markedMetrics, source);

const assertEdgeLayoutUsesFilmLanes = (layoutMetrics) => {
  const topTextBottom = layoutMetrics.topMarkingY + layoutMetrics.edgeTextHeight;
  const bottomHoleBottom = layoutMetrics.bottomY + layoutMetrics.holeHeight;
  const bottomDxBottom = layoutMetrics.bottomDxY + layoutMetrics.dxCodeHeight;
  const bottomFrameBottom = layoutMetrics.bottomMarkingY + layoutMetrics.edgeTextHeight;
  assert.ok(topTextBottom + layoutMetrics.edgeGap <= layoutMetrics.topY);
  assert.ok(layoutMetrics.bottomDxY < bottomHoleBottom, 'DX は孔の外端とわずかに重なる');
  assert.ok(layoutMetrics.bottomDxY > layoutMetrics.bottomY + layoutMetrics.holeHeight / 2);
  assert.ok(layoutMetrics.bottomMarkingY >= bottomHoleBottom);
  assert.ok(Math.abs(bottomDxBottom - layoutMetrics.outputHeight) < 0.001);
  assert.ok(bottomFrameBottom < layoutMetrics.outputHeight);
};

assertEdgeLayoutUsesFilmLanes(markedMetrics);
assertEdgeLayoutUsesFilmLanes(getSprocketFrameMetrics(360, 240, {
  edgeMarkings: {
    textEnabled: true,
    text: 'KODAK PORTRA 400',
    frameNumberEnabled: true,
    frameNumber: 18,
    frameNumberHole: 2,
    dxEnabled: true,
    dx1: 82,
    dx2: 3
  }
}));

const thirtyFiveMetrics = getSprocketFrameMetrics(360, 240, {
  edgeMarkings: {
    textEnabled: true,
    frameNumberEnabled: true,
    frameNumber: 18,
    frameNumberHole: 2,
    dxEnabled: true
  }
});
const approxEqual = (actual, expected, tolerance, label) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected}`);
};
approxEqual(
  thirtyFiveMetrics.bandHeight / 240,
  ((THIRTY_FIVE_MM_SPROCKET_SPEC.filmWidthMm - THIRTY_FIVE_MM_SPROCKET_SPEC.stillFrameHeightMm) / 2)
    / THIRTY_FIVE_MM_SPROCKET_SPEC.stillFrameHeightMm,
  0.01,
  '35mm edge band ratio'
);
assert.equal(thirtyFiveMetrics.perforationsPerFrame, THIRTY_FIVE_MM_SPROCKET_SPEC.perforationsPerStillFrame);
assert.ok(thirtyFiveMetrics.holeCount > THIRTY_FIVE_MM_SPROCKET_SPEC.perforationsPerStillFrame);
assert.ok(thirtyFiveMetrics.startX < 0);
assert.ok(thirtyFiveMetrics.startX + thirtyFiveMetrics.holeWidth <= 0);
assert.ok(thirtyFiveMetrics.startX + (thirtyFiveMetrics.holeCount - 1) * thirtyFiveMetrics.pitch >= thirtyFiveMetrics.outputWidth);
approxEqual(thirtyFiveMetrics.pitch / thirtyFiveMetrics.imagePxPerMmX, THIRTY_FIVE_MM_SPROCKET_SPEC.perforationPitchMm, 0.08, '35mm perforation pitch');
approxEqual(thirtyFiveMetrics.holeWidth / thirtyFiveMetrics.imagePxPerMmX, THIRTY_FIVE_MM_SPROCKET_SPEC.perforationWidthMm, 0.08, '35mm perforation width');
approxEqual(thirtyFiveMetrics.holeHeight / thirtyFiveMetrics.filmEdgePxPerMmY, THIRTY_FIVE_MM_SPROCKET_SPEC.perforationHeightMm, 0.08, '35mm perforation height');
assert.equal(thirtyFiveMetrics.dxCodeHeight, thirtyFiveMetrics.dxBarHeight * 2 + thirtyFiveMetrics.dxRowGap);
assert.ok(thirtyFiveMetrics.dxCodeHeight >= Math.round(thirtyFiveMetrics.filmEdgePxPerMmY * 1.5));

const hasMarkingColor = (() => {
  for (let i = 0; i < marked.data.length; i += 4) {
    if (marked.data[i] >= 235 && marked.data[i + 1] >= 165 && marked.data[i + 2] <= 80) {
      return true;
    }
  }
  return false;
})();
assert.equal(hasMarkingColor, true);

const shiftedBaseMetrics = getSprocketFrameMetrics(360, 240);
const shiftedMetrics = getSprocketFrameMetrics(360, 240, {
  edgeMarkings: { firstHoleOffsetMm: 1 }
});
assert.notEqual(shiftedMetrics.startX, shiftedBaseMetrics.startX);

const normalized = normalizeSprocketEdgeMarkings({
  frameNumber: 999,
  frameNumberHole: 99,
  firstHoleOffsetMm: -9,
  dx1: 999,
  dx2: -5,
  halfFrameMarksEnabled: false,
  overexposureStrength: 99,
  fontStyle: 'bad-style',
  fontFamily: 'A'.repeat(120),
  holeColor: '#123456',
  letteringColor: '#abc'
});
assert.equal(normalized.frameNumber, 99);
assert.equal(normalized.frameNumberHole, 8);
assert.equal(normalized.firstHoleOffsetMm, -2.5);
assert.equal(normalized.dx1, 126);
assert.equal(normalized.dx2, 0);
assert.equal(normalized.halfFrameMarksEnabled, false);
assert.equal(normalized.overexposureStrength, 2);
assert.equal(normalized.fontStyle, DEFAULT_SPROCKET_EDGE_MARKINGS.fontStyle);
assert.equal(normalized.fontFamily.length, 80);
assert.deepEqual(normalized.holeColor, [18, 52, 86, 255]);
assert.deepEqual(normalized.letteringColor, [170, 187, 204, 255]);

const dxBlocks = buildDxEdgeCodeBlocks({ dx1: 82, dx2: 3, frameNumber: 18 });
assert.ok(dxBlocks.some((block) => block.column === 26 && block.row === 1));
assert.ok(dxBlocks.some((block) => block.column === 29 && block.row === 0));
assert.ok(dxBlocks.some((block) => block.column === 30 && block.row === 1));
const dxABlocks = buildDxEdgeCodeBlocks({ dx1: 82, dx2: 3, frameNumber: 18, aFlag: true });
assert.ok(dxABlocks.some((block) => block.column === 24 && block.row === 1));
// Parity counts set bits, not the numeric sum: 2 = 0b10 has one set bit (odd)
// although the value itself is even, so the parity bar must be present.
const dxParityBlocks = buildDxEdgeCodeBlocks({ dx1: 2, dx2: 0, frameNumber: 0, aFlag: false });
assert.ok(dxParityBlocks.some((block) => block.column === 26 && block.row === 1), 'DX parity follows the set-bit count');
// 3 = 0b11 has two set bits (even) although the value is odd: no parity bar.
const dxEvenBlocks = buildDxEdgeCodeBlocks({ dx1: 3, dx2: 0, frameNumber: 0, aFlag: false });
assert.ok(!dxEvenBlocks.some((block) => block.column === 26 && block.row === 1), 'even set-bit count clears the parity bar');

assert.equal(hasSprocketFrameEnabled({ sprocketHolesEnabled: true }), true);
assert.equal(hasSprocketFrameEnabled({ sprocketHolesEnabled: false }), false);
assert.equal(hasSprocketFrameEnabled(null), false);

// 走査風の柔辺・露光は追加した縁だけに限定し、通常/背景経路を一致させる。
const naturalSource = new ImageData(new Uint8ClampedArray(360 * 240 * 4).fill(90), 360, 240);
for (let i = 3; i < naturalSource.data.length; i += 4) naturalSource.data[i] = 255;
for (const overexposedSprockets of [false, true]) {
  const options = { edgeMarkings: { ...markedOptions.edgeMarkings, overexposedSprockets } };
  const layout = getSprocketFrameMetrics(360, 240, options);
  const composed = composeSprocketFrame(naturalSource, options);
  const background = composeSprocketFrameBackground(naturalSource, options);
  assertPhotoRegionMatchesSource(composed, layout, naturalSource);
  assert.deepEqual(composeSprocketFrame(naturalSource, options).data, composed.data, '再描画で粒状感がちらつかない');
  for (let y = 0; y < composed.height; y++) for (let x = 0; x < composed.width; x++) {
    const inPhoto = y >= layout.bandHeight && y < layout.bottomBandTop && x >= layout.sideMargin && x < layout.sideMargin + 360;
    const i = (y * composed.width + x) * 4;
    if (!inPhoto) assert.deepEqual(background.data.subarray(i, i + 4), composed.data.subarray(i, i + 4));
    else assert.equal(background.data[i + 3], 0);
  }
}

const softLayout = getSprocketFrameMetrics(360, 240);
const cutout = composeSprocketFrame(naturalSource, { transparentHoles: true });
let softPixels = 0;
for (let i = 0; i < cutout.data.length; i += 4) {
  if (cutout.data[i + 3] > 0 && cutout.data[i + 3] < 255) softPixels++;
}
assert.ok(softPixels > 100, '齿孔の輪郭に連続した部分被覆を含む');
assertPhotoRegionMatchesSource(cutout, softLayout, naturalSource);

const quietOptions = { edgeMarkings: { textEnabled: true, text: 'HARMAN PHOENIX II 200', dxEnabled: true, frameNumberEnabled: true, letteringColor: '#c47a00' } };
const quietLayout = getSprocketFrameMetrics(360, 240, quietOptions);
const quiet = composeSprocketFrame(naturalSource, quietOptions);
let inkPixels = 0;
for (let y = 0; y < quietLayout.topY - 2; y++) for (let x = 0; x < quiet.width; x++) {
  const i = (y * quiet.width + x) * 4;
  if (quiet.data[i] > 40) {
    inkPixels++;
    assert.ok(quiet.data[i] <= 196 && quiet.data[i + 1] <= 122, '連結部も加算発光せず設定色の範囲内');
  }
}
assert.ok(inkPixels > 100);
for (let n = 0; n < quietLayout.holeCount; n++) {
  const x = Math.round(quietLayout.startX + n * quietLayout.pitch + quietLayout.holeWidth / 2);
  if (x < 0 || x >= quiet.width) continue;
  const y = Math.floor(quietLayout.bottomY + quietLayout.holeHeight - 2);
  const i = (y * quiet.width + x) * 4;
  assert.deepEqual(Array.from(quiet.data.subarray(i, i + 4)), [255, 255, 255, 255], 'DX は打ち抜き部分に残らない');
}
const panoramicLayout = getSprocketFrameMetrics(720, 240, quietOptions);
assert.equal(panoramicLayout.holeWidth, quietLayout.holeWidth);
assert.equal(panoramicLayout.holeHeight, quietLayout.holeHeight);
assert.equal(panoramicLayout.pitch, quietLayout.pitch);
assert.ok(panoramicLayout.holeCount > quietLayout.holeCount, '横長では齿孔を引き伸ばさず個数を増やす');

const portraitSource = new ImageData(new Uint8ClampedArray(240 * 360 * 4).fill(90), 240, 360);
for (let i = 3; i < portraitSource.data.length; i += 4) portraitSource.data[i] = 255;
const portraitFrame = composeSprocketFrame(portraitSource, quietOptions);
assert.equal(portraitFrame.width, quiet.height);
assert.equal(portraitFrame.height, quiet.width);
for (let y = 0; y < 360; y++) for (let x = 0; x < 240; x++) {
  const i = ((y + quietLayout.sideMargin) * portraitFrame.width + x + quietLayout.bandHeight) * 4;
  assert.deepEqual(Array.from(portraitFrame.data.subarray(i, i + 4)), [90, 90, 90, 255]);
}

// Native glyphs load before export and keep their designed 12px grid.
const originalOffscreenCanvas = globalThis.OffscreenCanvas;
const originalFontFace = globalThis.FontFace;
const originalDocument = globalThis.document;
const canvasLabels = [];
const canvasSizes = [];
globalThis.document = { fonts: { add() {} } };
globalThis.FontFace = class { async load() { return this; } };
globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    canvasSizes.push([width, height]);
  }
  getContext() {
    return {
      measureText: () => ({ width: 12, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 1 }),
      clearRect() {},
      scale() { assert.fail('Native pixel outlines must not be fitted or resampled'); },
      fillText(text, x, y) {
        canvasLabels.push(text);
        assert.ok(Number.isInteger(x) && Number.isInteger(y), 'Use integer origins');
        if (Array.from(text).length === 1 && text !== '𠮷') assert.match(this.font, /^400 12px "NC Film Edge /);
      },
      getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) })
    };
  }
};
try {
  const loadingOptions = { edgeMarkings: { textEnabled: true, text: '中文' } };
  assert.equal(areSprocketFrameFontsReady(loadingOptions), false);
  composeSprocketFrame(source, loadingOptions);
  assert.equal(canvasLabels.length, 0, 'Do not sample a system fallback while the native font loads');
  await ensureSprocketFrameFonts(loadingOptions);
  assert.equal(areSprocketFrameFontsReady(loadingOptions), true);
  composeSprocketFrame(source, loadingOptions);
  assert.ok(canvasLabels.includes('中'), 'Loading completion replaces the temporary blank');

  for (const compose of [composeSprocketFrame, composeSprocketFrameBackground]) {
    const fontLocale = compose === composeSprocketFrame ? 'ja' : 'ko';
    for (const text of ['中文胶片', '日本語フィルム', '한국어 필름', 'Portra 400 東京・京都', '𠮷野家']) {
      canvasLabels.length = 0;
      canvasSizes.length = 0;
      const options = { edgeMarkings: { textEnabled: true, text, fontLocale } };
      await ensureSprocketFrameFonts(options);
      compose(source, options);
      assert.ok(canvasLabels.length > 0, `Unicode bitmap required for ${text}`);
      assert.ok(canvasLabels.every((label) => Array.from(text).includes(label)), 'Sample the original Unicode code points');
      assert.ok(canvasSizes.every(([w, h]) => w === h && (w === 12 || (text.includes('𠮷') && w === 16))), 'CJK uses its native 12px grid; only missing glyphs fall back');
      canvasLabels.length = 0;
      compose(naturalSource, options);
      assert.equal(canvasLabels.length, 0, 'Reuse the same bitmap at larger output sizes');
    }
    canvasLabels.length = 0;
    compose(source, { edgeMarkings: { textEnabled: true, text: 'Kodak Portra 160' } });
    assert.equal(canvasLabels.length, 0, 'Supported Latin labels retain the original bitmap style');
    compose(source, { edgeMarkings: { textEnabled: true, text: 'Kodak', fontStyle: 'serif' } });
    assert.ok(canvasLabels.includes('Kodak'), 'Explicit canvas font selections still apply');
  }
} finally {
  if (originalOffscreenCanvas === undefined) delete globalThis.OffscreenCanvas;
  else globalThis.OffscreenCanvas = originalOffscreenCanvas;
  if (originalFontFace === undefined) delete globalThis.FontFace;
  else globalThis.FontFace = originalFontFace;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
}
assert.equal(
  normalizeSprocketEdgeMarkings({ text: '中'.repeat(47) + '𠮷尾' }).text,
  '中'.repeat(47) + '𠮷',
  'The text limit must not split supplementary CJK characters'
);

// The frame is composed in steps (rows, holes, markings) so that an export can
// pause between them. What the steps draw is pinned to what the single pass
// drew before them (FNV-1a of the frame and of its background, taken at
// 4f09b4c7), and the sliced composer returns the same frame.
{
  const { composeSprocketFrameAsync } = await import('./sprocketFrame.js');
  const fnv = (data) => { let h = 2166136261; for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };
  const frameOf = (w, h) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = (x * 7 + y * 3) & 255; d[i + 1] = (x * 5 + y * 11) & 255; d[i + 2] = (x ^ y) & 255; d[i + 3] = 255; }
    return new ImageData(d, w, h);
  };
  const E = DEFAULT_SPROCKET_EDGE_MARKINGS;
  const optionSets = {
    plain: {},
    markings: { edgeMarkings: { ...E, textEnabled: true, text: 'NEO ANALOG LAB 400', frameNumberEnabled: true, dxEnabled: true } },
    glow: { edgeMarkings: { ...E, overexposedSprockets: true, overexposureStrength: 1.4 } },
    all: { edgeMarkings: { ...E, textEnabled: true, frameNumberEnabled: true, frameNumber: 7, dxEnabled: true, dx1: 108, dx2: 10, overexposedSprockets: true, firstHoleOffsetMm: 1.3, halfFrameMarksEnabled: true } },
    holes: { transparentHoles: true, filmColor: [20, 12, 9, 255], edgeMarkings: { ...E, dxEnabled: true, holeColor: '#112233' } }
  };
  const pinned = {
    '640x427 plain': '676x623:44480184 bg:f0f7f404',
    '640x427 all': '676x623:f3ababec bg:d87b9c6c',
    '1203x801 markings': '1269x1167:996506d9 bg:c8239adb',
    '1203x801 glow': '1269x1167:1c279644 bg:06d96046',
    '427x640 all': '623x676:e6ac3c5c bg:a297cb88',
    '960x320 all': '986x466:c7d2f772 bg:4eabf172',
    '97x61 holes': '113x133:21da6b98 bg:eb4a5b2d'
};
  for (const [key, expected] of Object.entries(pinned)) {
    const [size, name] = key.split(' '), [w, h] = size.split('x').map(Number);
    const image = frameOf(w, h), options = optionSets[name];
    const whole = composeSprocketFrame(image, options), background = composeSprocketFrameBackground(image, options);
    assert.equal(`${whole.width}x${whole.height}:${fnv(whole.data)} bg:${fnv(background.data)}`, expected, `${key}: the frame is the one the single pass drew`);
    // Every step ends a slice, and two frames are composed at once: the
    // sliced frames are the same bytes, and neither sees the other's markings.
    let pauses = 0;
    const pause = () => { pauses++; return Promise.resolve(); };
    const [sliced, other] = await Promise.all([
      composeSprocketFrameAsync(image, options, { budgetMs: 0, pause }),
      composeSprocketFrameAsync(frameOf(h + 40, w), optionSets.all, { budgetMs: 0, pause })
    ]);
    assert.equal(fnv(sliced.data), fnv(whole.data), `${key}: sliced and whole agree`);
    assert.equal(fnv(other.data), fnv(composeSprocketFrame(frameOf(h + 40, w), optionSets.all).data), `${key}: a frame composed alongside is its own`);
    assert.ok(pauses > 10, `${key}: the composer paused between steps (${pauses})`);
    const sliceBackground = await composeSprocketFrameAsync(image, options, { budgetMs: 0, pause, includePhoto: false });
    assert.equal(fnv(sliceBackground.data), fnv(background.data));
  }
  // With a budget the composer pauses only when a slice has run its time.
  let pauses = 0;
  await composeSprocketFrameAsync(frameOf(640, 427), optionSets.all, { budgetMs: 1e9, pause: () => { pauses++; return Promise.resolve(); } });
  assert.equal(pauses, 0, 'no pause inside the budget');
}

// Brand styles (edgeMarkingStyles.js). A setting without a style, or with an
// unknown one, is custom: byte for byte the frame drawn before styles existed.
// Each style's frame is pinned, keeps the photo's pixels, and is the same
// composed in slices.
{
  const { composeSprocketFrameAsync, styledFrameSlots } = await import('./sprocketFrame.js');
  const { applyEdgeMarkingStyle, edgeMarkingStyle } = await import('../analysis/edgeMarkingStyles.js');
  const fnv = (data) => { let h = 2166136261; for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };
  const frameOf = (w, h) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = (x * 7 + y * 3) & 255; d[i + 1] = (x * 5 + y * 11) & 255; d[i + 2] = (x ^ y) & 255; d[i + 3] = 255; }
    return new ImageData(d, w, h);
  };
  const E = DEFAULT_SPROCKET_EDGE_MARKINGS;
  const legacy = { ...E, textEnabled: true, text: 'NEO ANALOG LAB 400', frameNumberEnabled: true, dxEnabled: true };
  delete legacy.style;
  const image = frameOf(1203, 801);
  const legacyHash = fnv(composeSprocketFrame(image, { edgeMarkings: legacy }).data);
  assert.equal(legacyHash, '996506d9', 'a setting saved before styles draws the pinned frame');
  assert.equal(fnv(composeSprocketFrame(image, { edgeMarkings: { ...legacy, style: 'custom' } }).data), legacyHash);
  assert.equal(fnv(composeSprocketFrame(image, { edgeMarkings: { ...legacy, style: 'agfa' } }).data), legacyHash, 'an unknown id is custom');
  assert.equal(normalizeSprocketEdgeMarkings({}).style, 'custom');
  assert.equal(normalizeSprocketEdgeMarkings({ style: 'fujiSlide' }).style, 'fujiSlide');

  const styled = (id, extra = {}) => ({ edgeMarkings: { ...applyEdgeMarkingStyle(E, id), frameNumber: 31, ...extra } });
  const pinnedStyles = {
    kodakColor: '1269x1167:eced2f14',
    ilford: '1269x1167:5490bfa7',
    ilfordDelta: '1269x1167:1e9cb1a3',
    kodakBw: '1269x1167:d420f5ba',
    kodakSlide: '1269x1167:03dc8ccb',
    fujiColor: '1269x1167:8a237a46',
    fujiSlide: '1269x1167:eb9ed89d',
    fujiAcros: '1269x1167:564fc973',
    fomapan: '1269x1167:49ad92ee',
    agfaApx: '1269x1167:044c7810',
    rolleiRpx: '1269x1167:9a2a1180',
    rolleiRetro: '1269x1167:e513c2af',
    agfaVista: '1269x1167:624f425c',
    kodakVision3: '1269x1167:41960e7f',
    cineStill: '1269x1167:5a55ce29',
    fujifilmUs: '1269x1167:5287127b',
    kentmere: '1269x1167:afa4559f',
    harmanPhoenix: '1269x1167:8e59d582',
    bergger: '1269x1167:90aab8c8',
    leicaMonopan: '1269x1167:2bda3c46',
    luckyShd: '1269x1167:5248209b',
    lomography: '1269x1167:dc390589',
    plain: '1269x1167:01d5229c'
  };
  const plainFrame = composeSprocketFrame(image, { edgeMarkings: { ...E } });
  for (const [id, expected] of Object.entries(pinnedStyles)) {
    const options = styled(id);
    const whole = composeSprocketFrame(image, options);
    const metricsOf = getSprocketFrameMetrics(image.width, image.height, options);
    assert.equal(`${whole.width}x${whole.height}:${fnv(whole.data)}`, expected, `${id}: pinned frame`);
    assertPhotoRegionMatchesSource(whole, metricsOf, image);
    // The markings are on the film: the border differs from a bare one.
    assert.notEqual(fnv(whole.data), fnv(plainFrame.data), `${id}: markings drawn`);
    let pauses = 0;
    const sliced = await composeSprocketFrameAsync(image, options, { budgetMs: 0, pause: () => { pauses++; return Promise.resolve(); } });
    assert.equal(fnv(sliced.data), fnv(whole.data), `${id}: sliced and whole agree`);
    assert.ok(pauses > 10);
    // Switching every marking off leaves the bare border.
    const off = composeSprocketFrame(image, styled(id, { textEnabled: false, frameNumberEnabled: false, dxEnabled: false }));
    assert.equal(fnv(off.data), fnv(composeSprocketFrame(image, { edgeMarkings: { ...E, textEnabled: false } }).data), `${id}: nothing when all switches are off`);
  }
  // A portrait photo keeps its pixels too.
  const portrait = frameOf(401, 601);
  const portraitFrame = composeSprocketFrame(portrait, styled('kodakColor'));
  assert.equal(portraitFrame.width, getSprocketFrameMetrics(601, 401, styled('kodakColor')).outputHeight);

  // The frames a style numbers: eight perforations apart, numbered on from
  // the photo's own number, the main number at the film's phase to the holes.
  const m = getSprocketFrameMetrics(1203, 801, styled('kodakColor'));
  const slots = styledFrameSlots(m, { frameNumber: 31 }, edgeMarkingStyle('kodakColor'));
  const own = slots.find((slot) => slot.number === 31);
  assert.ok(Math.abs(own.x - (m.frameStartX + 1.5 * m.pitch)) < 1e-9);
  assert.ok(slots.every((slot, i) => i === 0 || Math.abs(slot.x - slots[i - 1].x - 8 * m.pitch) < 1e-9));
  // Fomapan numbers every four perforations, counting on by one; its name,
  // speed and batch number come once every 24 numbers, from the number that
  // leaves 3 (51, 75): frame 51 shows the name, frame 63 none of the group.
  const foma = edgeMarkingStyle('fomapan');
  const fm = getSprocketFrameMetrics(1203, 801, styled('fomapan'));
  const fomaSlots = styledFrameSlots(fm, { frameNumber: 51 }, foma);
  assert.ok(fomaSlots.every((slot, i) => i === 0 || (Math.abs(slot.x - fomaSlots[i - 1].x - 4 * fm.pitch) < 1e-9 && slot.count === fomaSlots[i - 1].count + 1)));
  assert.ok(Math.abs(fomaSlots.find((slot) => slot.number === 51).x - (fm.frameStartX + 1.7 * fm.pitch)) < 1e-9);
  // The slots reach back far enough for the batch number 26 perforations after its number.
  assert.ok(fomaSlots[0].x < -26 * fm.pitch);
  const topRail = (frame) => fnv(frame.data.subarray(0, fm.topY * frame.width * 4));
  const fomaFrame = (number, extra = {}) => composeSprocketFrame(image, styled('fomapan', { frameNumber: number, ...extra }));
  assert.notEqual(topRail(fomaFrame(51)), topRail(fomaFrame(51, { textEnabled: false })), 'the name is printed after 51');
  assert.equal(topRail(fomaFrame(63)), topRail(fomaFrame(63, { textEnabled: false })), 'nothing of the group is near 63');
  assert.notEqual(topRail(fomaFrame(53)), topRail(fomaFrame(53, { textEnabled: false })), 'the speed is printed after 54');
  // Fomapan 200: odd numbers half a perforation earlier (3.5 then 4.5
  // apart), the name, speed and batch every 40 perforations along the film.
  const foma200Slots = styledFrameSlots(fm, { frameNumber: 24, text: 'FOMAPAN 200' }, foma);
  const gap = (n) => (foma200Slots.find((slot) => slot.number === n + 1).x - foma200Slots.find((slot) => slot.number === n).x) / fm.pitch;
  assert.ok(Math.abs(gap(24) - 3.5) < 1e-9 && Math.abs(gap(25) - 4.5) < 1e-9);
  assert.ok(Math.abs(foma200Slots.find((slot) => slot.number === 24).x - (fm.frameStartX + 1.64 * fm.pitch)) < 1e-9);
  assert.ok(foma200Slots.every((slot) => Math.abs(slot.nextPerf - slot.perf - (slot.count % 2 ? 4.5 : 3.5)) < 1e-9));
  const foma200 = (number, extra = {}) => composeSprocketFrame(image, styled('fomapan', { text: 'FOMAPAN 200', frameNumber: number, ...extra }));
  assert.equal(topRail(foma200(4)), topRail(foma200(14)), 'the group repeats every 40 perforations');
  assert.notEqual(topRail(foma200(4)), topRail(foma200(6)));
  assert.equal(fnv(foma200(24).data), '2363bb88', 'Fomapan 200 frame pinned');

  // Ilford Delta: the text edge repeats every three frames, locked to the
  // numbers: "DELTA 400 PROFESSIONAL" after 30, nothing after 31, "ILFORD"
  // before and the emulsion code after 32.
  const deltaFrame = (number, extra = {}) => composeSprocketFrame(image, styled('ilfordDelta', { frameNumber: number, ...extra }));
  const dm = getSprocketFrameMetrics(1203, 801, styled('ilfordDelta'));
  const deltaTop = (frame) => fnv(frame.data.subarray(0, dm.topY * frame.width * 4));
  assert.equal(deltaTop(deltaFrame(33)), deltaTop(deltaFrame(30)), 'three frames on, the same text edge');
  assert.equal(deltaTop(deltaFrame(36)), deltaTop(deltaFrame(30)));
  assert.notEqual(deltaTop(deltaFrame(31)), deltaTop(deltaFrame(30)), 'the next frame shows another part of the cycle');
  assert.notEqual(deltaTop(deltaFrame(32)), deltaTop(deltaFrame(31)));
  assert.notEqual(deltaTop(deltaFrame(30)), deltaTop(deltaFrame(30, { textEnabled: false })), 'the line is printed after 30');
  assert.notEqual(deltaTop(deltaFrame(32, { text: 'DELTA 400 PROFESSIONAL' })), deltaTop(deltaFrame(32, { text: 'DELTA 3200 PROFESSIONAL' })), 'the code follows the stock (none known for 3200)');

  // Fujicolor's stripes follow the stock: C200 and Superia X-TRA 400 draw their own.
  const fujiStock = (text) => fnv(composeSprocketFrame(image, styled('fujiColor', { text })).data);
  assert.equal(new Set(['S-200', '200', 'S-400', 'PRO400H'].map(fujiStock)).size, 4);
  assert.equal(fujiStock('S-400'), '37393ccb', 'X-TRA 400 frame pinned');

  // Stocks with prints of their own: Kentmere's two letter sizes, Phoenix II, Vista 400.
  const stockFrame = (id, text) => fnv(composeSprocketFrame(image, styled(id, { text })).data);
  assert.deepEqual(['K 400', 'K 100', 'KENTMERE PAN 200'].map((t) => stockFrame('kentmere', t)), ['afa4559f', 'f1e5a200', 'fe6b0b75']);
  assert.equal(stockFrame('harmanPhoenix', 'HARMAN PHOENIX II 200'), '276950ba');
  assert.equal(stockFrame('agfaVista', '400N'), 'c0b70406');
  // Pan F Plus, XP2 Super and Ortho Plus print Ilford's layout with their own
  // names, codes and DX numbers; Ortho Plus prints no bars.
  assert.deepEqual(['ILFORD PAN F PLUS', 'ILFORD XP2 SUPER', 'ILFORD ORTHO PLUS'].map((t) => stockFrame('ilford', t)), ['c994300d', 'b05f57d3', '4e255eb2']);
  {
    const im = getSprocketFrameMetrics(1203, 801, styled('ilford'));
    const dxRail = (text, dxEnabled) => fnv(composeSprocketFrame(image, styled('ilford', { text, dxEnabled })).data.subarray((im.outputHeight - im.bandHeight) * im.outputWidth * 4));
    assert.equal(dxRail('ILFORD ORTHO PLUS', true), dxRail('ILFORD ORTHO PLUS', false), 'Ortho Plus: no DX code');
    assert.notEqual(dxRail('ILFORD HP5 PLUS', true), dxRail('ILFORD HP5 PLUS', false));
  }
  // Rollei Retro: the name every 14 perforations and the code every 28, not
  // locked to the frames; seven frames (56 perforations) on, the same text edge.
  {
    const rm = getSprocketFrameMetrics(1203, 801, styled('rolleiRetro'));
    const retroTop = (number) => fnv(composeSprocketFrame(image, styled('rolleiRetro', { frameNumber: number })).data.subarray(0, rm.topY * rm.outputWidth * 4));
    assert.equal(retroTop(38), retroTop(31));
    assert.notEqual(retroTop(32), retroTop(31));
    assert.notEqual(retroTop(35), retroTop(31), 'four frames on: another part of both cycles');
    assert.deepEqual(['ROLLEI SUPERPAN 200', 'ROLLEI RPX 25'].map((t) => stockFrame('rolleiRetro', t)), ['d1d61807', 'a5a7a2eb']);
  }
  // Bergger prints its name in mixed case: the lower case is drawn as such.
  assert.notEqual(stockFrame('bergger', 'BERGGER Pancro400'), stockFrame('bergger', 'BERGGER PANCRO400'));
  assert.equal(stockFrame('bergger', 'BERGGER PANCRO400'), 'f1134380');
  // Kodak Pro Image 100 and T-Max P3200 print their own codes in Kodak's places.
  assert.deepEqual([stockFrame('kodakColor', 'KODAK PRO 100'), stockFrame('kodakBw', 'KODAK P3200TMZ')], ['d93f253c', '71f47300']);
  // Elite Chrome EB-3, EBX and ED-3: Ektachrome's places in heavier strokes.
  assert.deepEqual(['KODAK EB-3', 'KODAK EBX', 'KODAK ED-3'].map((t) => stockFrame('kodakSlide', t)), ['03c5c435', '9f15a359', '111a3a25']);
  assert.equal(stockFrame('kodakSlide', 'KODAK E100'), '03dc8ccb', 'Ektachrome keeps its weight');
  // Velvia 50 and 100: Provia's layout, their numbers nearer the hole before them.
  assert.deepEqual(['FUJI RVP50', 'FUJI RVP100'].map((t) => stockFrame('fujiSlide', t)), ['084ddf5a', 'b352e2ba']);
  {
    const sm = getSprocketFrameMetrics(1203, 801, styled('fujiSlide'));
    const own = (text) => styledFrameSlots(sm, { frameNumber: 31, text }, edgeMarkingStyle('fujiSlide')).find((slot) => slot.number === 31).x;
    assert.ok(Math.abs(own('FUJI RDPIII') - own('FUJI RVP50') - 0.55 * sm.pitch) < 1e-9);
  }
  // A stock whose rolls print different codes draws one per roll: the first
  // without a roll seed (the pinned frames), the seed's own on every frame of it.
  {
    const vistaFrame = (frameNumber, rollSeed) => fnv(composeSprocketFrame(image, styled('agfaVista', { frameNumber, rollSeed })).data);
    assert.equal(vistaFrame(31, ''), '624f425c');
    assert.equal(vistaFrame(30, 'b'), '40a0ff90', '"C63" after 30');
    assert.notEqual(vistaFrame(30, 'b'), vistaFrame(30, ''));
    assert.equal(vistaFrame(30, 'a'), vistaFrame(30, ''), 'a seed that picks the first code draws the default');
  }

  // Vision3: the 64-perforation cycle sits along the film by the frame
  // number, eight perforations a frame; the count goes up once a cycle.
  const vis = edgeMarkingStyle('kodakVision3');
  const vm = getSprocketFrameMetrics(1203, 801, styled('kodakVision3'));
  const at32 = styledFrameSlots(vm, { frameNumber: 32 }, vis), at33 = styledFrameSlots(vm, { frameNumber: 33 }, vis);
  const own32 = at32.find((slot) => Math.abs(slot.x - (vm.frameStartX + 0.2 * vm.pitch)) < 1e-9);
  assert.ok(own32 && own32.count === 4, 'frame 32 starts the fifth cycle');
  assert.ok(at33.some((slot) => Math.abs(slot.x - (vm.frameStartX + (0.2 - 8) * vm.pitch)) < 1e-9 && slot.count === 4), 'frame 33 is eight perforations further on');
  assert.ok(at32.every((slot, i) => i === 0 || Math.abs(slot.x - at32[i - 1].x - 64 * vm.pitch) < 1e-9));
  const bottomRail = (frame) => fnv(frame.data.subarray((frame.height - vm.bandHeight) * frame.width * 4));
  const visFrame = (number, extra = {}) => composeSprocketFrame(image, styled('kodakVision3', { frameNumber: number, ...extra }));
  assert.notEqual(bottomRail(visFrame(32)), bottomRail(visFrame(33)), 'each frame shows its own part of the cycle');
  assert.notEqual(bottomRail(visFrame(32)), bottomRail(visFrame(40)), 'a cycle later the count has gone up');
  // Frame 31 shows two of the hyphens before the next key number; they follow the frame-number switch.
  assert.notEqual(fnv(visFrame(31, { textEnabled: false, dxEnabled: false }).data), fnv(visFrame(31, { textEnabled: false, dxEnabled: false, frameNumberEnabled: false }).data));

  // A key number longer than the film's own never runs into its bar code:
  // the bar code moves along, and past the next print the text is set narrower.
  {
    const inkColumns = (frame, blank) => {
      const columns = new Set();
      for (let y = frame.height - vm.bandHeight; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
        const i = (y * frame.width + x) * 4;
        if (Math.abs(frame.data[i] - blank.data[i]) > 24) columns.add(x);
      }
      return columns;
    };
    for (const text of ['HITCHCOCK AHV 5207', 'ALFRED HITCHCOCK PRESENTS VERTIGO 5207']) {
      let both = 0;
      for (let number = 32; number < 40; number++) {
        const blank = visFrame(number, { text, textEnabled: false, dxEnabled: false, frameNumberEnabled: false });
        const letters = inkColumns(visFrame(number, { text, dxEnabled: false, frameNumberEnabled: false }), blank);
        const bars = inkColumns(visFrame(number, { text, textEnabled: false, frameNumberEnabled: false }), blank);
        if (letters.size && bars.size) both++;
        for (const x of bars) assert.ok(!letters.has(x), `"${text}" frame ${number}: bar code clear of the key number at ${x}`);
      }
      assert.ok(both > 0, `"${text}": a frame shows a key number beside its bar code`);
    }
  }

  // Letters the style has no shape for fall back to the pixel font.
  const cjk = composeSprocketFrame(image, styled('kodakColor', { text: 'KODAK 中文' }));
  assertPhotoRegionMatchesSource(cjk, getSprocketFrameMetrics(1203, 801, styled('kodakColor')), image);
}

// Film strips (contact sheets): several pictures on one continuous film.
{
  const { composeFilmStrip, composeFilmStripAsync, filmStripGeometry, fitPictureInWindow } = await import('./sprocketFrame.js');
  const { applyEdgeMarkingStyle } = await import('../analysis/edgeMarkingStyles.js');
  const fnv = (data) => { let h = 2166136261; for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };
  const E = DEFAULT_SPROCKET_EDGE_MARKINGS;
  const windowHeight = 120;
  const geometry = filmStripGeometry(6, { windowHeight });
  const picture = (seed, w = geometry.windowWidth, h = geometry.windowHeight) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) { d[i * 4] = (i * 7 + seed * 31) & 255; d[i * 4 + 1] = (i * 3 + seed * 17) & 255; d[i * 4 + 2] = (seed * 50) & 255; d[i * 4 + 3] = 255; }
    return new ImageData(d, w, h);
  };
  const pictures = [1, 2, 3, 4, 5, 6].map((n) => ({ imageData: picture(n), number: n + 9 }));
  const kodak = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'kodakColor') }, windowHeight };
  const strip = composeFilmStrip(pictures, kodak);
  // Frames eight perforations apart, 1.7 mm of film between pictures (the
  // custom border's strip keeps 2 mm); at a page's size (459 px pictures on
  // A4) the gap comes out within a pixel of that.
  assert.equal(geometry.framePitch, 8 * geometry.pitch);
  const a4 = filmStripGeometry(6, { windowHeight: 459 }), a4Legacy = filmStripGeometry(6, { windowHeight: 459, legacy: true });
  assert.equal(a4.windowWidth, a4Legacy.windowWidth, 'the picture keeps its pixels');
  assert.ok(Math.abs((a4.framePitch - a4.windowWidth) / a4.pxPerMm - 1.7) < 1 / a4.pxPerMm * 4, `1.7 mm between pictures (${((a4.framePitch - a4.windowWidth) / a4.pxPerMm).toFixed(2)})`);
  assert.ok(Math.abs((a4Legacy.framePitch - a4Legacy.windowWidth) / a4Legacy.pxPerMm - 2) < 1 / a4Legacy.pxPerMm * 4);
  assert.equal(strip.windows.length, 6);
  for (let i = 1; i < 6; i++) assert.equal(strip.windows[i].x - strip.windows[i - 1].x, geometry.framePitch);

  assert.equal(strip.width, 6 * geometry.framePitch, 'the cuts fall half-way between frames');
  // Each window holds its picture's pixels unchanged.
  strip.windows.forEach((window, i) => {
    const source = pictures[i].imageData;
    for (const [x, y] of [[0, 0], [source.width - 1, 0], [17, 33], [source.width - 1, source.height - 1]]) {
      const a = (y * source.width + x) * 4, b = ((window.y + y) * strip.width + window.x + x) * 4;
      assert.deepEqual(Array.from(strip.data.slice(b, b + 4)), Array.from(source.data.slice(a, a + 4)), `picture ${i} pixel ${x},${y}`);
    }
  });
  // The perforations run on through the gaps: one pitch apart from end to end.
  const holeRow = Math.round(geometry.pxPerMm * 3.4), lefts = [];
  for (let x = 1; x < strip.width; x++) {
    const i = (holeRow * strip.width + x) * 4, j = i - 4;
    if (strip.data[i] > 200 && strip.data[j] <= 200) lefts.push(x);
  }
  assert.ok(lefts.length >= 6 * 8 - 1, `holes along the strip (${lefts.length})`);
  for (let i = 1; i < lefts.length; i++) assert.ok(Math.abs(lefts[i] - lefts[i - 1] - geometry.pitch) <= 1, `hole ${i} keeps the 4.75 mm pitch across frame boundaries`);
  // Each frame carries its own number: changing one frame's number changes the film.
  const renumbered = composeFilmStrip(pictures.map((p, i) => (i === 3 ? { ...p, number: 40 } : p)), kodak);
  assert.notEqual(fnv(renumbered.data), fnv(strip.data));
  // Custom markings number per frame too.
  const custom = { edgeMarkings: { ...E, textEnabled: true, frameNumberEnabled: true, dxEnabled: true }, windowHeight };
  assert.notEqual(fnv(composeFilmStrip(pictures, custom).data), fnv(composeFilmStrip(pictures.map((p, i) => (i === 2 ? { ...p, number: 50 } : p)), custom).data));
  // Pinned, and the same composed in slices.
  const pinnedStrips = {
    kodakStrip: '925ba90d',
    customStrip: '05e05db1',
    halfStrip: 'cf909192'
  };
  const half = { ...kodak, halfFrame: true };
  const halfGeometry = filmStripGeometry(5, { windowHeight, halfFrame: true });
  const halfPictures = [1, 2, 3, 4, 5].map((n) => ({ imageData: picture(n, halfGeometry.windowWidth, windowHeight), number: Math.ceil(n / 2) + 9 }));
  const halfStrip = composeFilmStrip(halfPictures, half);
  assert.equal(halfGeometry.framePitch, 4 * halfGeometry.pitch, 'half-frames four perforations apart');
  assert.equal(halfStrip.width, 5 * halfGeometry.framePitch);
  assert.equal(fnv(strip.data), pinnedStrips.kodakStrip, 'kodak strip pinned');
  assert.equal(fnv(composeFilmStrip(pictures, custom).data), pinnedStrips.customStrip, 'custom strip pinned');
  assert.equal(fnv(halfStrip.data), pinnedStrips.halfStrip, 'half-frame strip pinned');
  let pauses = 0;
  const sliced = await composeFilmStripAsync(pictures, kodak, { budgetMs: 0, pause: () => { pauses++; return Promise.resolve(); } });
  assert.equal(fnv(sliced.data), fnv(strip.data), 'sliced and whole agree');
  assert.ok(pauses > 10);
  // Fomapan numbers every four perforations: along a strip the numbers count
  // on along the film from the first picture (two per full frame, one per
  // half-frame), whatever the later pictures' own numbers, and its name,
  // speed and batch number come where the film prints them (every 24 numbers).
  const foma = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'fomapan') }, windowHeight };
  const fomaPictures = [1, 2, 3, 4, 5, 6].map((n) => ({ imageData: picture(n), number: 2 * n + 22 }));
  const fomaStrip = composeFilmStrip(fomaPictures, foma);
  assert.equal(fnv(composeFilmStrip(fomaPictures.map((p, i) => (i === 3 ? { ...p, number: 7 } : p)), foma).data), fnv(fomaStrip.data), 'the film counts on from the first picture');
  assert.notEqual(fnv(composeFilmStrip(fomaPictures.map((p, i) => (i === 0 ? { ...p, number: 25 } : p)), foma).data), fnv(fomaStrip.data));
  const fomaOff = composeFilmStrip(fomaPictures, { ...foma, edgeMarkings: { ...foma.edgeMarkings, textEnabled: false } });
  assert.notEqual(fnv(fomaOff.data), fnv(fomaStrip.data), 'the strip from 24 carries the group after 27');
  assert.equal(fnv(fomaStrip.data), '9a0e2699', 'fomapan strip pinned');
  const fomaHalf = composeFilmStrip([1, 2, 3, 4, 5].map((n) => ({ imageData: picture(n, halfGeometry.windowWidth, windowHeight), number: n + 47 })), { ...foma, halfFrame: true });
  assert.equal(fnv(fomaHalf.data), '79a361b8', 'fomapan half-frame strip pinned');
  // AgfaPhoto APX prints its name after odd numbers and its emulsion code
  // after even ones: along a strip each frame by its own number.
  const apx = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'agfaApx') }, windowHeight };
  const apxStrip = composeFilmStrip(pictures, apx);
  assert.notEqual(fnv(composeFilmStrip(pictures.map((p) => ({ ...p, number: p.number + 1 })), apx).data), fnv(apxStrip.data), 'name and code change places with the numbers');
  assert.equal(fnv(apxStrip.data), 'f82cb47e', 'APX strip pinned');
  // Ilford Delta's text edge repeats every three frames with the numbers:
  // along a strip each frame by its own number, so the line falls after
  // every number divisible by three.
  const delta = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'ilfordDelta') }, windowHeight };
  const deltaStrip = composeFilmStrip(pictures, delta);
  assert.notEqual(fnv(composeFilmStrip(pictures.map((p) => ({ ...p, number: p.number + 1 })), delta).data), fnv(deltaStrip.data), 'the cycle moves with the numbers');
  const deltaRail = (strip) => fnv(strip.data.subarray(0, Math.round(geometry.pxPerMm * 2) * strip.width * 4));
  assert.equal(deltaRail(composeFilmStrip(pictures.map((p) => ({ ...p, number: p.number + 3 })), delta)), deltaRail(deltaStrip), 'three numbers on, the same text edge');
  assert.equal(fnv(deltaStrip.data), 'a359b7e1', 'Delta strip pinned');
  // Agfa Vista 200 prints its code after even numbers and the roll length
  // after the numbers that leave 3 over 4: along a strip by each frame's number.
  const vista = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'agfaVista') }, windowHeight };
  const vistaStrip = composeFilmStrip(pictures, vista);
  assert.notEqual(deltaRail(composeFilmStrip(pictures.map((p) => ({ ...p, number: p.number + 2 })), vista)), deltaRail(vistaStrip), 'two numbers on, the roll length moves');
  assert.equal(deltaRail(composeFilmStrip(pictures.map((p) => ({ ...p, number: p.number + 4 })), vista)), deltaRail(vistaStrip), 'four numbers on, the same text edge');
  assert.equal(fnv(vistaStrip.data), 'a461a4f3', 'Vista strip pinned');
  // Rollei RPX prints its emulsion code after the numbers that leave 8 over
  // 24: a strip of 7-12 carries it after 8, the same strip 24 numbers on again.
  const rpx = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'rolleiRpx') }, windowHeight };
  const rpxPictures = pictures.map((p) => ({ ...p, number: p.number - 3 }));
  const rpxStrip = composeFilmStrip(rpxPictures, rpx);
  assert.notEqual(deltaRail(composeFilmStrip(rpxPictures.map((p) => ({ ...p, number: p.number + 4 })), rpx)), deltaRail(rpxStrip), 'four numbers on, the code is elsewhere');
  assert.notEqual(deltaRail(composeFilmStrip(rpxPictures.map((p) => ({ ...p, number: p.number + 16 })), rpx)), deltaRail(rpxStrip), 'not after 24');
  assert.equal(deltaRail(composeFilmStrip(rpxPictures.map((p) => ({ ...p, number: p.number + 24 })), rpx)), deltaRail(rpxStrip), '24 numbers on, the same text edge');
  assert.equal(fnv(rpxStrip.data), '2a6e328c', 'RPX strip pinned');
  // Harman's emulsion code after the numbers that leave 2 over three
  // (Kentmere, Phoenix, Ilford, Acros II): three numbers on, the same text edge.
  for (const id of ['kentmere', 'harmanPhoenix', 'ilford', 'fujiAcros']) {
    const film = { edgeMarkings: { ...applyEdgeMarkingStyle(E, id), ...(id === 'kentmere' ? { text: 'K 100' } : {}) }, windowHeight };
    const base = composeFilmStrip(pictures, film);
    assert.equal(deltaRail(composeFilmStrip(pictures.map((p) => ({ ...p, number: p.number + 3 })), film)), deltaRail(base), `${id}: three numbers on, the same text edge`);
    assert.notEqual(deltaRail(composeFilmStrip(pictures.map((p) => ({ ...p, number: p.number + 1 })), film)), deltaRail(base), `${id}: the code moves with the numbers`);
  }
  assert.equal(fnv(composeFilmStrip(pictures, { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'kentmere') }, windowHeight }).data), 'dba2c371', 'Kentmere strip pinned');
  assert.equal(fnv(composeFilmStrip(pictures, { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'harmanPhoenix') }, windowHeight }).data), '167a2597', 'Phoenix strip pinned');
  // Kodak Vision3's cycle is 64 perforations: along a strip it runs on
  // unbroken from the first picture's place on the film (its frame number,
  // eight perforations a frame), whatever the later pictures' numbers.
  const vision = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'kodakVision3') }, windowHeight };
  const visionPictures = [1, 2, 3, 4, 5, 6].map((n) => ({ imageData: picture(n), number: n + 29 }));
  const visionStrip = composeFilmStrip(visionPictures, vision);
  assert.equal(fnv(composeFilmStrip(visionPictures.map((p, i) => (i === 4 ? { ...p, number: 2 } : p)), vision).data), fnv(visionStrip.data), 'the cycle follows the film, not the later numbers');
  assert.notEqual(fnv(composeFilmStrip(visionPictures.map((p, i) => (i === 0 ? { ...p, number: 31 } : p)), vision).data), fnv(visionStrip.data), 'the first picture places the cycle');
  assert.equal(fnv(visionStrip.data), '3f8077b5', 'Vision3 strip pinned');
  // A short last strip; a portrait picture turned a quarter clockwise into
  // its window; a square one fitted inside, never stretched.
  assert.deepEqual(fitPictureInWindow(400, 600, 180, 120), { rotate: true, x: 0, y: 0, width: 180, height: 120 });
  assert.deepEqual(fitPictureInWindow(500, 500, 180, 120), { rotate: false, x: 30, y: 0, width: 120, height: 120 });
  assert.deepEqual(fitPictureInWindow(600, 400, 90, 120), { rotate: true, x: 5, y: 0, width: 80, height: 120 }, 'a landscape picture turns into a half-frame window');
  const short = composeFilmStrip([{ imageData: picture(1, 400, 600), number: 36 }, { imageData: null, number: 37 }], kodak);
  assert.equal(short.width, 2 * geometry.framePitch);
  assert.equal(short.windows.length, 1, 'a frame that failed leaves film in its window');
  // A portrait picture's top row becomes its right-hand column (clockwise).
  const portrait = picture(9, 40, 60);
  const turned = composeFilmStrip([{ imageData: portrait, number: 1 }], { ...kodak, windowHeight: 40 });
  assert.equal(turned.windows[0].width, 60);
  const topLeft = Array.from(portrait.data.slice(0, 4));
  const w0 = turned.windows[0], at = ((w0.y) * turned.width + w0.x + w0.width - 1) * 4;
  assert.deepEqual(Array.from(turned.data.slice(at, at + 4)), topLeft, 'turned clockwise');
}

// The neighbouring frames: the film runs on past the picture by the gap
// between two frames and a sliver of the photo before and after.
{
  const { NEIGHBOUR_FRAME_GAP_MM, NEIGHBOUR_FRAME_SLIVER_MM, neighbourFrameEdges, styledFrameSlots, composeSprocketFrameAsync } = await import('./sprocketFrame.js');
  const { applyEdgeMarkingStyle, edgeMarkingStyle } = await import('../analysis/edgeMarkingStyles.js');
  const fnv = (data) => { let h = 2166136261; for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };
  const E = DEFAULT_SPROCKET_EDGE_MARKINGS;
  const NEIGHBOUR_PINS = { custom: '948x700:69159f85', kodak: '948x700:e349dca7', portrait: '700x948:5f51e7e1' };
  const picture = (seed, w, h) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = (x * 5 + y * 3 + seed * 41) & 255; d[i + 1] = (x * 2 + y * 7 + seed * 13) & 255; d[i + 2] = (x + y + seed * 90) & 255; d[i + 3] = 255;
    }
    return new ImageData(d, w, h);
  };
  const pixel = (image, x, y) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
  const rotateCw = (image) => {
    const out = new Uint8ClampedArray(image.data.length);
    for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) out.set(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4), (x * image.height + image.height - 1 - y) * 4);
    return new ImageData(out, image.height, image.width);
  };
  // 20 px per mm: the picture 36 x 24 mm.
  const H = 480, W = 720;
  const main = picture(1, W, H), before = picture(2, W, H), after = picture(3, W, H);
  const on = { ...E, neighbourFrames: true };
  const plain = getSprocketFrameMetrics(W, H, { edgeMarkings: E });
  const m = getSprocketFrameMetrics(W, H, { edgeMarkings: on });
  assert.equal(normalizeSprocketEdgeMarkings({}).neighbourFrames, false, 'off unless asked for');
  assert.equal(plain.neighbourGap, 0);
  assert.equal(plain.outputWidth, getSprocketFrameMetrics(W, H).outputWidth, 'off: the frame as before');
  // Geometry: the film between two pictures as strips show it (1.7 mm), then the sliver.
  assert.equal(NEIGHBOUR_FRAME_GAP_MM, 1.7);
  assert.equal(m.neighbourGap, Math.round(NEIGHBOUR_FRAME_GAP_MM * m.imagePxPerMmX));
  assert.ok(Math.abs(m.neighbourGap / m.imagePxPerMmX - 1.7) < 0.05, `a 1.7 mm gap (${m.neighbourGap} px)`);
  assert.equal(m.neighbourWidth, Math.round(NEIGHBOUR_FRAME_SLIVER_MM * m.imagePxPerMmX));
  assert.equal(m.sideMargin, m.neighbourGap + m.neighbourWidth);
  assert.equal(m.outputWidth, W + 2 * (m.neighbourGap + m.neighbourWidth), 'equal slivers on both sides');
  assert.equal(m.outputHeight, plain.outputHeight, 'the film is as wide as before');
  assert.equal(m.pitch, plain.pitch);
  const options = { edgeMarkings: on, neighbourFrames: { previous: before, next: after } };
  const framed = composeSprocketFrame(main, options);
  assert.equal(framed.width, m.outputWidth);
  assertPhotoRegionMatchesSource(framed, m, main);
  // Each sliver is its neighbour's own pixels, at the same scale and on the
  // same frame line: the end of the photo before, the start of the photo after.
  const leftOfNext = m.sideMargin + W + m.neighbourGap;
  for (let y = 0; y < H; y += 7) {
    for (let x = 0; x < m.neighbourWidth; x++) {
      assert.deepEqual(pixel(framed, x, m.bandHeight + y), pixel(before, W - m.neighbourWidth + x, y), `previous ${x},${y}`);
      assert.deepEqual(pixel(framed, leftOfNext + x, m.bandHeight + y), pixel(after, x, y), `next ${x},${y}`);
    }
  }
  // Between them, film: the same film as a frame without neighbours.
  const bare = composeSprocketFrame(main, { edgeMarkings: on });
  for (let y = 0; y < m.outputHeight; y += 5) {
    for (const x of [m.neighbourWidth, m.sideMargin - 1, leftOfNext - 1, m.sideMargin + W]) assert.deepEqual(pixel(framed, x, y), pixel(bare, x, y), `gap ${x},${y}`);
    for (const x of [0, 3, m.outputWidth - 1]) {
      if (y >= m.bandHeight && y < m.bandHeight + H) continue;
      assert.deepEqual(pixel(framed, x, y), pixel(bare, x, y), `band ${x},${y}`);
    }
  }
  // A side without a neighbour (the first or last photo, one that failed) is film.
  const firstOfRoll = composeSprocketFrame(main, { edgeMarkings: on, neighbourFrames: { previous: null, next: after } });
  for (let y = m.bandHeight; y < m.bandHeight + H; y += 9) for (let x = 0; x < m.sideMargin; x += 3) assert.deepEqual(pixel(firstOfRoll, x, y), pixel(bare, x, y), `no previous ${x},${y}`);
  assert.deepEqual(pixel(firstOfRoll, leftOfNext, m.bandHeight), pixel(after, 0, 0));
  // The switch off: whatever neighbours are passed, the frame is the one before.
  assert.equal(fnv(composeSprocketFrame(main, { edgeMarkings: E, neighbourFrames: { previous: before, next: after } }).data), fnv(composeSprocketFrame(main, { edgeMarkings: E }).data));
  // The perforations keep their pitch over the whole width, past the joins.
  const holeRow = m.topY + Math.floor(m.holeHeight / 2), lefts = [];
  for (let x = 1; x < framed.width; x++) if (framed.data[(holeRow * framed.width + x) * 4] > 200 && framed.data[(holeRow * framed.width + x - 1) * 4] <= 200) lefts.push(x);
  assert.ok(lefts.length >= 9, `holes across the frame (${lefts.length})`);
  for (let i = 1; i < lefts.length; i++) assert.ok(Math.abs(lefts[i] - lefts[i - 1] - m.pitch) <= 1, `hole ${i} keeps the pitch`);
  assert.ok(lefts[0] < m.neighbourWidth && lefts[lefts.length - 1] > leftOfNext, 'holes beside the neighbours too');
  // The neighbours' frame numbers: one frame on and one back, eight perforations away.
  const kodak = { ...applyEdgeMarkingStyle(E, 'kodakColor'), frameNumber: 18, neighbourFrames: true };
  const km = getSprocketFrameMetrics(W, H, { edgeMarkings: kodak });
  const slots = styledFrameSlots(km, normalizeSprocketEdgeMarkings(kodak), edgeMarkingStyle('kodakColor'));
  const own = slots.find((slot) => slot.number === 18);
  assert.equal(slots.find((slot) => slot.number === 19).x - own.x, 8 * km.pitch);
  assert.equal(own.x - slots.find((slot) => slot.number === 17).x, 8 * km.pitch);
  const kodakFramed = composeSprocketFrame(main, { edgeMarkings: kodak, neighbourFrames: { previous: before, next: after } });
  // Where the markings fall: the same places as on a strip of the three
  // frames numbered 17, 18 and 19 drawn at the same scale (the film base
  // differs, the print does not; a contact sheet's strip takes its pictures
  // as 24.2 mm tall).
  const { composeFilmStrip } = await import('./sprocketFrame.js');
  const inkMask = (frame, blank, left, width) => {
    const mask = [];
    for (let y = 0; y < frame.height; y++) for (let x = left; x < left + width; x++) {
      const i = (y * frame.width + x) * 4;
      mask.push(Math.abs(frame.data[i] - blank.data[i]) + Math.abs(frame.data[i + 1] - blank.data[i + 1]) > 24 ? 1 : 0);
    }
    return mask;
  };
  const unmarked = { ...kodak, textEnabled: false, frameNumberEnabled: false, dxEnabled: false };
  const single = inkMask(kodakFramed, composeSprocketFrame(main, { edgeMarkings: unmarked, neighbourFrames: { previous: before, next: after } }), 0, km.outputWidth);
  const three = (edge) => composeFilmStrip([17, 18, 19].map((number, i) => ({ imageData: [before, main, after][i], number })), { edgeMarkings: edge, windowHeight: H, pictureHeightMm: 24 });
  const strip = three(kodak);
  const middle = strip.windows[1].x - km.sideMargin;
  const stripMask = inkMask(strip, three(unmarked), middle, km.outputWidth);
  let agree = 0, inked = 0;
  for (let i = 0; i < single.length; i++) { if (single[i] || stripMask[i]) inked++; if (single[i] && stripMask[i]) agree++; }
  assert.ok(inked > 2000 && agree / inked > 0.97, `the print of frames 17-19 where a strip has it (${agree}/${inked})`);
  const rightBand = (frame) => { const rows = []; for (let y = 0; y < km.outputHeight; y++) { if (y >= km.bandHeight && y < km.bandHeight + H) continue; rows.push(...frame.data.subarray((y * frame.width + leftOfNext) * 4, (y * frame.width + frame.width) * 4)); } return fnv(rows); };
  assert.notEqual(rightBand(kodakFramed), rightBand(composeSprocketFrame(main, { edgeMarkings: { ...kodak, frameNumber: 28 }, neighbourFrames: { previous: before, next: after } })), 'the film beside the next frame follows the numbers');
  // A portrait neighbour lies in the gate turned a quarter clockwise, as on a strip.
  const tall = picture(4, H, W);
  const withTall = composeSprocketFrame(main, { edgeMarkings: on, neighbourFrames: { previous: before, next: tall } });
  const tallTurned = rotateCw(tall);
  for (let y = 0; y < H; y += 11) for (let x = 0; x < m.neighbourWidth; x += 2) assert.deepEqual(pixel(withTall, leftOfNext + x, m.bandHeight + y), pixel(tallTurned, x, y), `portrait next ${x},${y}`);
  // A portrait photo: the film runs up it, its neighbours below (before) and above (after).
  const upright = picture(5, H, W);
  const pm = getSprocketFrameMetrics(W, H, { edgeMarkings: on });
  const portraitFramed = composeSprocketFrame(upright, { edgeMarkings: on, neighbourFrames: { previous: before, next: tall } });
  assert.equal(portraitFramed.width, pm.outputHeight);
  assert.equal(portraitFramed.height, pm.outputWidth);
  for (let y = 0; y < W; y += 13) for (let x = 0; x < H; x += 13) assert.deepEqual(pixel(portraitFramed, pm.bandHeight + x, pm.sideMargin + y), pixel(upright, x, y));
  // Below: the landscape photo before, turned a quarter clockwise like a
  // strip's, its end nearest the gap; above: the portrait photo after, upright.
  const beforeTurned = rotateCw(before);
  const belowTop = pm.sideMargin + W + pm.neighbourGap;
  for (let y = 0; y < pm.neighbourWidth; y += 2) for (let x = 0; x < H; x += 9) {
    assert.deepEqual(pixel(portraitFramed, pm.bandHeight + x, belowTop + y), pixel(beforeTurned, x, y), `portrait photo, previous ${x},${y}`);
    assert.deepEqual(pixel(portraitFramed, pm.bandHeight + x, pm.neighbourWidth - 1 - y), pixel(tall, x, W - 1 - y), `portrait photo, next ${x},${y}`);
  }
  // What neighbourFrameEdges keeps of a photo frames it as the whole photo does.
  const square = picture(6, 600, 600);
  for (const [photo, label] of [[main, 'landscape'], [upright, 'portrait']]) {
    for (const [a, b] of [[before, after], [tall, square], [square, before]]) {
      const whole = composeSprocketFrame(photo, { edgeMarkings: on, neighbourFrames: { previous: a, next: b } });
      const edges = composeSprocketFrame(photo, { edgeMarkings: on, neighbourFrames: { previous: neighbourFrameEdges(a), next: neighbourFrameEdges(b) } });
      assert.equal(fnv(edges.data), fnv(whole.data), `${label} photo, ${a.width}x${a.height} / ${b.width}x${b.height}: the edges are enough`);
    }
  }
  // With natural film the gap follows the camera's advance: the kept edges
  // still hold all a sliver reads, whatever the frame's number.
  for (let n = 1; n <= 40; n++) {
    const natural = { ...on, natural: 1, frameNumber: n };
    const whole = composeSprocketFrame(main, { edgeMarkings: natural, neighbourFrames: { previous: before, next: after } });
    const edges = composeSprocketFrame(main, { edgeMarkings: natural, neighbourFrames: { previous: neighbourFrameEdges(before), next: neighbourFrameEdges(after) } });
    assert.equal(fnv(edges.data), fnv(whole.data), `natural film, frame ${n}: the edges are enough`);
  }
  const kept = neighbourFrameEdges(before);
  assert.equal(kept.parts.length, 2);
  assert.ok(kept.parts.every((part) => part.imageData.height === H && part.imageData.width < W / 5), 'only the two ends of the long side');
  // A neighbour twice the size is reduced by area: each pixel the mean of four.
  const big = picture(7, 2 * W, 2 * H);
  const reduced = composeSprocketFrame(main, { edgeMarkings: on, neighbourFrames: { previous: null, next: big } });
  for (const [x, y] of [[0, 0], [5, 17], [m.neighbourWidth - 1, H - 1]]) {
    const mean = [0, 1, 2, 3].map((c) => (pixel(big, 2 * x, 2 * y)[c] + pixel(big, 2 * x + 1, 2 * y)[c] + pixel(big, 2 * x, 2 * y + 1)[c] + pixel(big, 2 * x + 1, 2 * y + 1)[c]) / 4);
    pixel(reduced, leftOfNext + x, m.bandHeight + y).forEach((v, c) => assert.ok(Math.abs(v - mean[c]) <= 0.5, `area mean ${x},${y}`));
  }
  // The background keeps the neighbours and leaves the photo's hole clear.
  const background = composeSprocketFrameBackground(main, options);
  assert.deepEqual(pixel(background, 0, m.bandHeight), pixel(before, W - m.neighbourWidth, 0));
  assert.deepEqual(pixel(background, m.sideMargin, m.bandHeight), [0, 0, 0, 0]);
  // Overexposed perforations take the neighbours' light beside them, never touching a picture.
  const glow = { ...on, overexposedSprockets: true };
  const glowing = composeSprocketFrame(main, { edgeMarkings: glow, neighbourFrames: { previous: before, next: after } });
  assertPhotoRegionMatchesSource(glowing, m, main);
  assert.deepEqual(pixel(glowing, 2, m.bandHeight + 5), pixel(before, W - m.neighbourWidth + 2, 5));
  const glowBand = (frame) => fnv(frame.data.subarray(0, m.bandHeight * frame.width * 4));
  assert.notEqual(glowBand(glowing), glowBand(composeSprocketFrame(main, { edgeMarkings: glow })), 'the smear reads the neighbours');
  // Sliced as the export composes it, the same frame; pinned.
  let pauses = 0;
  const sliced = await composeSprocketFrameAsync(main, { edgeMarkings: kodak, neighbourFrames: { previous: before, next: after } }, { budgetMs: 0, pause: () => { pauses++; return Promise.resolve(); } });
  assert.equal(fnv(sliced.data), fnv(kodakFramed.data), 'sliced and whole agree');
  assert.ok(pauses > 10);
  assert.equal(`${framed.width}x${framed.height}:${fnv(framed.data)}`, NEIGHBOUR_PINS.custom, 'custom border with neighbours pinned');
  assert.equal(`${kodakFramed.width}x${kodakFramed.height}:${fnv(kodakFramed.data)}`, NEIGHBOUR_PINS.kodak, 'kodak border with neighbours pinned');
  assert.equal(`${portraitFramed.width}x${portraitFramed.height}:${fnv(portraitFramed.data)}`, NEIGHBOUR_PINS.portrait, 'portrait photo with neighbours pinned');
}

const NATURAL_PINS = {
  custom: '1269x1167:8ed2962c',
  ilford: '1269x1167:c5ce4b06',
  kodakColor: '1269x1167:f989b181',
  fujiColor: '1269x1167:afd2aed9',
  portrait: '585x635:c13402db',
  kodakStrip: '2256x346:00869078',
  customStrip: '2304x350:49592fa8',
  neighbours: '790x582:4011b2ea'
};
// Natural film (naturalFilm.js, docs/film-edge-rendering.md "Natural film").
// At strength 0 every pin above holds; at the default strength (1) the frame
// is deterministic and pinned, differs from frame to frame, keeps every photo
// pixel deeper than the gate's band, and its perforations keep their pitch.
{
  const { composeSprocketFrameAsync, composeFilmStrip, filmStripGeometry, naturalGateOf } = await import('./sprocketFrame.js');
  const { applyEdgeMarkingStyle } = await import('../analysis/edgeMarkingStyles.js');
  const { NATURAL_FILM } = await import('./naturalFilm.js');
  const fnv = (data) => { let h = 2166136261; for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };
  const frameOf = (w, h) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; d[i] = (x * 7 + y * 3) & 255; d[i + 1] = (x * 5 + y * 11) & 255; d[i + 2] = (x ^ y) & 255; d[i + 3] = 255; }
    return new ImageData(d, w, h);
  };
  const E = DEFAULT_SPROCKET_EDGE_MARKINGS;
  assert.equal(E.natural, 0, 'a setting without the switch is drawn as before');
  assert.equal(normalizeSprocketEdgeMarkings({ natural: 3 }).natural, 1);
  const legacy = { ...E, textEnabled: true, text: 'NEO ANALOG LAB 400', frameNumberEnabled: true, dxEnabled: true };
  const image = frameOf(1203, 801);
  assert.equal(fnv(composeSprocketFrame(image, { edgeMarkings: { ...legacy, natural: 0 } }).data), '996506d9', 'strength 0 is the pinned frame');
  const styled = (id, extra = {}) => ({ edgeMarkings: { ...applyEdgeMarkingStyle(E, id), frameNumber: 31, natural: 1, ...extra } });
  const pins = NATURAL_PINS;
  const got = {};
  const check = (key, frame) => { got[key] = `${frame.width}x${frame.height}:${fnv(frame.data)}`; };
  const custom = composeSprocketFrame(image, { edgeMarkings: { ...legacy, natural: 1 } });
  check('custom', custom);
  assert.equal(fnv(composeSprocketFrame(image, { edgeMarkings: { ...legacy, natural: 1 } }).data), fnv(custom.data), 'the same frame every time');
  assert.notEqual(fnv(custom.data), '996506d9', 'natural film differs from the drawn border');
  for (const id of ['ilford', 'kodakColor', 'fujiColor']) {
    const options = styled(id);
    const whole = composeSprocketFrame(image, options);
    check(id, whole);
    const sliced = await composeSprocketFrameAsync(image, options, { budgetMs: 0, pause: () => Promise.resolve() });
    assert.equal(fnv(sliced.data), fnv(whole.data), `${id}: sliced and whole agree`);
    assert.notEqual(fnv(composeSprocketFrame(image, styled(id, { frameNumber: 32 })).data), fnv(whole.data), `${id}: the next frame is its own`);
    // Same layout as without: the frame's size and the photo's place.
    assert.equal(whole.width, composeSprocketFrame(image, styled(id, { natural: 0 })).width);
  }
  check('portrait', composeSprocketFrame(frameOf(401, 601), styled('kodakColor')));

  // The photo's pixels: deeper than the gate's band each is the input's; in
  // the band some take the gate's shadow (round corners, soft edge).
  for (const [w, h] of [[1203, 801], [601, 401], [401, 601]]) {
    const photo = frameOf(w, h);
    const options = styled('kodakColor');
    const framed = composeSprocketFrame(photo, options);
    const gate = naturalGateOf(w, h, options);
    const band = gate.depth, pxPerMm = Math.min(w, h) / 24;
    assert.equal(band, Math.floor(NATURAL_FILM.gateBandMm * pxPerMm), 'the band is 0.2 mm of film');
    let changed = 0, deep = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = (y * w + x) * 4, b = ((gate.y + y) * framed.width + gate.x + x) * 4;
      const inBand = x < band || y < band || x >= w - band || y >= h - band;
      const same = framed.data[b] === photo.data[a] && framed.data[b + 1] === photo.data[a + 1] && framed.data[b + 2] === photo.data[a + 2] && framed.data[b + 3] === photo.data[a + 3];
      if (!inBand) { deep++; if (!same) assert.fail(`${w}x${h}: pixel ${x},${y} deeper than the band changed`); } else if (!same) changed++;
    }
    assert.ok(deep > 0 && changed > 0, `${w}x${h}: the gate falls on the band (${changed} pixels)`);
    // The display's background and the cached frame reproduce it: the band
    // is film with the gate's share as alpha, clear inside.
    const background = composeSprocketFrameBackground(photo, options);
    for (const [x, y] of [[0, 0], [band, band], [Math.floor(w / 2), 0], [Math.floor(w / 2), Math.floor(h / 2)]]) {
      const b = ((gate.y + y) * framed.width + gate.x + x) * 4;
      assert.equal(background.data[b + 3], gate.film(x, y), `${w}x${h}: background alpha at ${x},${y}`);
    }
  }
  // With the switch off nothing of the photo changes.
  assertPhotoRegionMatchesSource(composeSprocketFrame(image, styled('kodakColor', { natural: 0 })), getSprocketFrameMetrics(1203, 801), image);

  // Perforations: 4.75 mm apart on average, none off its grid by more than the
  // measured bound (0.012 mm, plus a pixel's rounding), the round KS corners.
  {
    const W = 3000, H = 2000, photo = frameOf(W, H);
    for (const options of [styled('ilford', { textEnabled: false, frameNumberEnabled: false, dxEnabled: false }), { edgeMarkings: { ...E, natural: 1 } }]) {
      const framed = composeSprocketFrame(photo, options);
      const m = getSprocketFrameMetrics(W, H, options);
      const pxPerMm = m.imagePxPerMmX;
      // Hole centres along the top row: white-weighted column centroids.
      const y0 = Math.round(m.topY + m.holeHeight * 0.3), y1 = Math.round(m.topY + m.holeHeight * 0.7);
      const column = new Float64Array(framed.width);
      for (let y = y0; y < y1; y++) for (let x = 0; x < framed.width; x++) column[x] += framed.data[(y * framed.width + x) * 4] / 255;
      // The film is near black: a column is in a hole where it is lighter.
      const floor = Math.min(...column), centres = [];
      for (let x = 0; x < framed.width;) {
        if (column[x] - floor > 0.05 * (y1 - y0)) {
          let sum = 0, weight = 0, k = x;
          for (; k < framed.width && column[k] - floor > 0.05 * (y1 - y0); k++) { sum += (k + 0.5) * (column[k] - floor); weight += column[k] - floor; }
          if (x > 0 && k < framed.width) centres.push(sum / weight);
          x = k;
        } else x++;
      }
      assert.ok(centres.length >= 7, `holes found (${centres.length})`);
      const n = centres.length, mean = centres.reduce((a, c) => a + c, 0) / n;
      let sxx = 0, sxy = 0;
      centres.forEach((c, i) => { sxx += (i - (n - 1) / 2) ** 2; sxy += (i - (n - 1) / 2) * (c - mean); });
      const pitch = sxy / sxx;
      assert.ok(Math.abs(pitch / pxPerMm - 4.75) < 0.01, `pitch ${(pitch / pxPerMm).toFixed(4)} mm`);
      centres.forEach((c, i) => {
        const off = Math.abs(c - (mean + (i - (n - 1) / 2) * pitch)) / pxPerMm;
        assert.ok(off <= 3 * NATURAL_FILM.holeJitterXMm + 1.5 / pxPerMm, `hole ${i} ${off.toFixed(4)} mm off its grid`);
      });
      // Where the holes sit against the picture moves by at most the measured phase.
      const plain = composeSprocketFrame(photo, { ...options, edgeMarkings: { ...options.edgeMarkings, natural: 0 } });
      const first = (frame) => { for (let x = 0; x < frame.width; x++) if (frame.data[(Math.round(m.topY + m.holeHeight / 2) * frame.width + x) * 4] > 128) return x; return -1; };
      assert.ok(Math.abs(first(framed) - first(plain)) / pxPerMm <= NATURAL_FILM.phaseRollMm + NATURAL_FILM.phaseFrameMm + 0.02, 'the film moves against the gate within the measured phase');
    }
  }

  // Strips: the six frames each its own, the gaps between pictures as the
  // camera's advance leaves them, the ends cut a little off square, clear beyond.
  {
    const windowHeight = 240, geometry = filmStripGeometry(6, { windowHeight });
    const picture = (seed) => { const d = new Uint8ClampedArray(geometry.windowWidth * windowHeight * 4); for (let i = 0; i < d.length / 4; i++) { d[i * 4] = (i * 7 + seed * 31) & 255; d[i * 4 + 1] = 200; d[i * 4 + 2] = (seed * 50) & 255; d[i * 4 + 3] = 255; } return new ImageData(d, geometry.windowWidth, windowHeight); };
    const pictures = [1, 2, 3, 4, 5, 6].map((n) => ({ imageData: picture(n), number: n + 9 }));
    const options = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'kodakColor'), natural: 1 }, windowHeight };
    const strip = composeFilmStrip(pictures, options);
    assert.equal(fnv(composeFilmStrip(pictures, options).data), fnv(strip.data), 'the same strip every time');
    check('kodakStrip', strip);
    check('customStrip', composeFilmStrip(pictures, { edgeMarkings: { ...E, textEnabled: true, frameNumberEnabled: true, dxEnabled: true, natural: 1 }, windowHeight }));
    assert.equal(strip.width, composeFilmStrip(pictures, { ...options, edgeMarkings: { ...options.edgeMarkings, natural: 0 } }).width, 'the strip keeps its length');
    const gaps = strip.windows.slice(1).map((w, i) => (w.x - strip.windows[i].x - w.width) / geometry.pxPerMm);
    assert.ok(new Set(gaps.map((g) => g.toFixed(2))).size > 1, `the gaps differ (${gaps.map((g) => g.toFixed(2))})`);
    for (const gap of gaps) assert.ok(gap > 1.7 - 2 * NATURAL_FILM.phaseFrameMm - 0.05 && gap < 1.7 + 2 * NATURAL_FILM.phaseFrameMm + 0.05, `gap ${gap.toFixed(2)} mm`);
    // Each picture's band: the gates of the six frames differ from each other.
    const bandOf = (w) => { const out = []; for (let x = 0; x < w.width; x++) out.push(...strip.data.subarray(((w.y) * strip.width + w.x + x) * 4, ((w.y) * strip.width + w.x + x) * 4 + 4)); return fnv(out); };
    assert.equal(new Set(strip.windows.map(bandOf)).size, 6, 'six frames, six gates');
    // The cut: clear film beyond it at an end, the picture never touched.
    let clear = 0;
    for (let y = 0; y < strip.height; y++) for (const x of [0, strip.width - 1]) if (strip.data[(y * strip.width + x) * 4 + 3] === 0) clear++;
    assert.ok(clear > 0, 'the ends are cut a little off square');
    strip.windows.forEach((w, i) => {
      const a = ((w.y + 20) * strip.width + w.x + 20) * 4, b = (20 * geometry.windowWidth + 20) * 4;
      // A window holds its picture (deeper than the band, unchanged).
      assert.deepEqual(Array.from(strip.data.slice(a, a + 4)), Array.from(pictures[i].imageData.data.slice(b, b + 4)));
    });
  }

  // The neighbouring frames: their gates too, and the gap to each as the
  // camera's advance leaves it; the same in slices.
  {
    const W = 600, H = 400, main = frameOf(W, H), before = frameOf(W, H), after = frameOf(W, H);
    const options = { edgeMarkings: { ...applyEdgeMarkingStyle(E, 'kodakColor'), frameNumber: 20, neighbourFrames: true, natural: 1 }, neighbourFrames: { previous: before, next: after } };
    const framed = composeSprocketFrame(main, options);
    check('neighbours', framed);
    const sliced = await composeSprocketFrameAsync(main, options, { budgetMs: 0, pause: () => Promise.resolve() });
    assert.equal(fnv(sliced.data), fnv(framed.data));
    const gate = naturalGateOf(W, H, options);
    for (let y = gate.depth; y < H - gate.depth; y += 7) for (let x = gate.depth; x < W - gate.depth; x += 11) {
      const a = (y * W + x) * 4, b = ((gate.y + y) * framed.width + gate.x + x) * 4;
      assert.deepEqual(Array.from(framed.data.slice(b, b + 4)), Array.from(main.data.slice(a, a + 4)));
    }
  }
  assert.deepEqual(got, pins, 'natural film frames pinned');
}

console.log('sprocketFrame.test.mjs passed');
