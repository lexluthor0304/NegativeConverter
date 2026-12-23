// Standalone Node test for rollAnalysis.js - run with:
// node negative2positive/src/app/rollAnalysis.test.mjs

import assert from 'node:assert/strict';
import {
  baseChromaticity,
  measureNegativeMean,
  aggregateRollAnalysis,
  exposureUnitsForStops,
  exposureMidGreyResponse,
  sanitizeRollFrameForSettings,
  rollFrameExposureUnits,
  rollFrameFor,
  rebalancePrints
} from './rollAnalysis.js';

if (typeof globalThis.ImageData === 'undefined') {
  globalThis.ImageData = class ImageData {
    constructor(data, width, height) {
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

// Chromaticity ignores light-box brightness.
{
  const a = baseChromaticity({ r: 216, g: 148, b: 94 });
  const b = baseChromaticity({ r: 108, g: 74, b: 47 });
  assert.ok(Math.abs(a.r - b.r) < 1e-9 && Math.abs(a.b - b.b) < 1e-9);
  assert.ok(a.luminance > b.luminance);
  assert.equal(baseChromaticity(null), null);
  assert.equal(baseChromaticity({ r: 0, g: 0, b: 0 }), null);
}

// Negative mean: brighter negative -> larger value; inset skips the border.
{
  const make = (inner, border) => {
    const w = 100; const h = 60;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const edge = x < 10 || x >= 90 || y < 6 || y >= 54;
      const v = edge ? border : inner;
      data[i] = data[i + 1] = data[i + 2] = v; data[i + 3] = 255;
    }
    return new ImageData(data, w, h);
  };
  const dim = measureNegativeMean(make(80, 255), 0.1);
  const bright = measureNegativeMean(make(160, 255), 0.1);
  assert.ok(bright > dim * 3, `bright ${bright} vs dim ${dim}`);
  const noBorderInfluence = measureNegativeMean(make(80, 0), 0.1);
  assert.ok(Math.abs(noBorderInfluence - dim) < 1e-6, 'border pixels are outside the inset');
}

const channels = (white, black, mean) => [0, 1, 2].map((ch) => ({
  whitePointOrigin: white + ch * 100, blackPointOrigin: black - ch * 100, meanPoint: mean, settingName: `ch${ch}`
}));

// Aggregation: consistent roll with one foreign frame.
{
  const frames = [
    { id: 'a', filmBase: { r: 216, g: 148, b: 94, method: 'rebate' }, channelData: channels(3000, 60000, 0.5), negativeMean: 0.30 },
    { id: 'b', filmBase: { r: 214, g: 150, b: 95, method: 'auto', confidence: 0.7 }, channelData: channels(2800, 58000, 0.48), negativeMean: 0.30 },
    { id: 'c', filmBase: { r: 218, g: 147, b: 92, method: 'auto', confidence: 0.8 }, channelData: channels(3200, 61000, 0.52), negativeMean: 0.60 },
    { id: 'd', filmBase: { r: 212, g: 149, b: 96, method: 'auto', confidence: 0.6 }, channelData: channels(3100, 59000, 0.5), negativeMean: 0.15 },
    // Different stock: greener, bluer base (Fuji-like) -> outlier.
    { id: 'x', filmBase: { r: 200, g: 170, b: 125, method: 'auto', confidence: 0.9 }, channelData: channels(9000, 40000, 0.3), negativeMean: 0.30 }
  ];
  const roll = aggregateRollAnalysis(frames);
  assert.equal(roll.count, 5);
  assert.equal(roll.usable, 4);
  assert.equal(roll.outlierCount, 1);
  const byId = Object.fromEntries(roll.frames.map((f) => [f.id, f]));
  assert.equal(byId.x.outlier, true);
  assert.deepEqual(byId.x.reasons, ['base-colour']);
  assert.equal(byId.a.outlier, false);
  // Roll base is a weighted median of the inliers, near the rebate sample.
  assert.ok(Math.abs(roll.filmBase.r - 215) <= 2 && Math.abs(roll.filmBase.g - 148) <= 2 && Math.abs(roll.filmBase.b - 94) <= 2, JSON.stringify(roll.filmBase));
  assert.equal(roll.filmBase.method, 'roll');
  assert.equal(roll.filmBase.r16, roll.filmBase.r * 257);
  // Shared channelData ignores the outlier's wild range.
  assert.ok(roll.channelData[0].whitePointOrigin >= 2800 && roll.channelData[0].whitePointOrigin <= 3100, JSON.stringify(roll.channelData[0]));
  assert.ok(roll.channelData[0].blackPointOrigin >= 59000 && roll.channelData[0].blackPointOrigin <= 61000);
  assert.equal(roll.channelData[2].settingName, 'ch2');
  // Exposure offsets: c is one stop thinner (brighter negative), d one stop denser.
  assert.ok(Math.abs(byId.c.offsetStops - 1) < 0.01, `c offset ${byId.c.offsetStops}`);
  assert.ok(Math.abs(byId.d.offsetStops + 1) < 0.01, `d offset ${byId.d.offsetStops}`);
  assert.equal(byId.a.offsetStops, 0);
}

// A print shares the balance of its film's layers and no levels. What each frame read on its own
// tells which of them are one film (printFilms.js); every film is matched to itself.
{
  // A frame by the colour of its film's base and greys, in stops of red and blue over green.
  const printed = (id, { base = [3.4, 0.2], greys = [-3.6, 0.4], codes = [200, 132, 84], ...more }, i = 0) => ({
    id, negativeMean: 0.3, filmBase: { r: codes[0], g: codes[1], b: codes[2], method: 'auto', confidence: .6 },
    channelData: [0, 1, 2].map((c) => {
      const at = [base[0], 0, base[1]][c], colour = [greys[0] + 0.1 * (i % 3 - 1), 0, greys[1] - 0.1 * (i % 2)][c];
      return { whitePointOrigin: 0, blackPointOrigin: 65535, meanPoint: 0.5, settingName: `ch${c}`,
        print: { bare: false, at, luma: [-3, -1.5, i / 10, 1.6], cast: [0, 0, 0, 0].map(() => colour + at), film: [0, 0, 0, 0], black: null, white: null, spread: 0.3 } };
    }), ...more
  });
  const rim = (id, film, i = 0, stops = 0) => { const frame = printed(id, film, i), k = 2 ** (stops / 2.2); frame.filmBase = { r: frame.filmBase.r * k, g: frame.filmBase.g * k, b: frame.filmBase.b * k, method: 'rebate', bare: true, confidence: .95 }; return frame; };
  const alone = (roll) => roll.frames.filter((frame) => frame.outlier).map((frame) => frame.id);
  const other = { base: [0.4, 0.2], greys: [1.4, -1.6], codes: [190, 170, 150] };

  // A roll. The base that was measured on a frame stays that frame's: a camera that exposes for
  // itself shows the same film at another level in every scan. A frame without takes the film's.
  const frames = [rim('a', {}, 0), rim('b', {}, 1, -.3), rim('dark', {}, 2, -2), rim('c', {}, 3, .2), printed('inside', { codes: [150, 70, 40] }, 4)];
  const roll = aggregateRollAnalysis(frames, { print: true }), byId = Object.fromEntries(roll.frames.map((f) => [f.id, f]));
  assert.deepEqual([roll.usable, roll.films, alone(roll)], [5, 1, []]);
  for (const frame of frames.slice(0, 4)) assert.equal(byId[frame.id].filmBase, frame.filmBase, 'its own base');
  assert.equal(byId.inside.filmBase, roll.filmBase, 'a frame that shows no clear film takes the roll\'s');
  assert.deepEqual([roll.filmBase.bare, roll.filmBase.method], [undefined, 'roll'], 'as a guess: how much light its own scan had is not known');
  assert.ok(Math.abs(roll.filmBase.r - 200) < 20, JSON.stringify(roll.filmBase));
  assert.deepEqual(roll.frames.map((frame) => frame.channelData[0].print.luma[2]), [0, .1, .2, .3, .4], 'every frame at its own exposure');
  assert.equal(new Set(roll.frames.map((frame) => JSON.stringify(frame.channelData[0].print.film))).size, 1, 'and one film for all');

  // A stranger among them keeps to itself, and so does a frame without a base.
  const mixed = aggregateRollAnalysis([...frames, rim('other', other, 5), { ...printed('none', {}, 6), filmBase: null }], { print: true });
  assert.deepEqual([alone(mixed), mixed.usable, mixed.outlierCount], [['other', 'none'], 5, 2]);
  assert.deepEqual(mixed.frames.slice(-2).map((frame) => frame.reasons), [['other-film'], ['no-base']]);
  assert.deepEqual(sanitizeRollFrameForSettings({ outlier: true, reasons: ['other-film'] }).reasons, ['other-film']);

  // Two films that came in together: each has its own base and balance.
  const second = [0, 1, 2, 3].map((i) => (i ? rim(`p${i}`, other, i) : printed('p0', { ...other, codes: [120, 90, 70] }, i)));
  const both = aggregateRollAnalysis([...frames, ...second], { print: true });
  assert.deepEqual([both.usable, both.films, both.frames.map((frame) => frame.film)], [9, 2, [0, 0, 0, 0, 0, 1, 1, 1, 1]]);
  assert.ok(Math.abs(both.frames[4].filmBase.b - 84) < 10 && Math.abs(both.frames[5].filmBase.b - 150) < 10, 'the base of its own film');
  assert.notDeepEqual(both.frames[0].channelData[0].print.film, both.frames[5].channelData[0].print.film);
  assert.equal(both.channelData, both.frames[0].channelData, 'the roll\'s record is the larger film\'s');
  // A frame is analysed again over the base it was given, and only its own film hears of it.
  const levels = new Map([...frames, ...second].map((frame) => [frame.id, frame.channelData]));
  assert.deepEqual(rebalancePrints(both, levels), both, 'the same readings are the same balance');
  levels.set('inside', printed('inside', { greys: [-2.6, 0.4] }, 4).channelData);
  const again = rebalancePrints(both, levels);
  assert.deepEqual(again.frames.map((frame) => frame.film), both.frames.map((frame) => frame.film), 'the films stay as they were told apart');
  assert.notDeepEqual(again.frames[0].channelData[0].print.film, both.frames[0].channelData[0].print.film);
  assert.deepEqual(again.frames[5].channelData, both.frames[5].channelData);
  levels.delete('dark');
  assert.equal(rebalancePrints(both, levels).frames[2].channelData, undefined, 'a frame that could not be analysed again has no levels');

  // A crop that missed the picture's edge reads its base off something else: the frame is still
  // the roll's and is printed over the roll's base. One that a person picked stays.
  const misread = { ...rim('misread', { base: [2.6, -0.7] }, 1), filmBase: { r: 160, g: 120, b: 60, method: 'rebate', bare: true } };
  const caught = aggregateRollAnalysis([...frames, misread], { print: true });
  assert.deepEqual([alone(caught), caught.frames[5].filmBase === caught.filmBase], [[], true]);
  assert.deepEqual([caught.filmBase.r, caught.filmBase.g, caught.filmBase.b], [roll.filmBase.r, roll.filmBase.g, roll.filmBase.b], 'and says nothing about the roll\'s');
  assert.deepEqual(alone(aggregateRollAnalysis([...frames, { ...misread, filmBase: { ...misread.filmBase, method: 'picked' } }], { print: true })), ['misread']);

  // Six films, a photo each: nothing to match.
  const bag = aggregateRollAnalysis([[3.4, .2, -3.6, .4], [.4, .2, 1.4, -1.6], [3, -.9, -.8, -.9], [.8, .1, -1.6, .2], [4, .2, -5.4, -1.2], [2.2, -1, -2.4, 1.6]].map(([a, b, c, d], i) => rim(`film${i}`, { base: [a, b], greys: [c, d] }, 0)), { print: true });
  assert.deepEqual([bag.usable, bag.films, bag.filmBase, bag.channelData, bag.frames.length], [0, 0, null, null, 6]);
  // Two photos somebody chose are one film because they say so.
  assert.deepEqual(alone(aggregateRollAnalysis([rim('a', {}), rim('b', other)], { print: true })), []);
  // Scans framed on the picture: a sea and a night among them are no other film. Their base is guessed.
  const inside = aggregateRollAnalysis([[125, 80, 49], [126, 82, 50], [124, 79, 48], [127, 80, 50], [156, 64, 33], [60, 38, 23]].map((codes, i) => printed(`f${i}`, { codes }, i)), { print: true });
  assert.deepEqual([alone(inside), inside.filmBase.bare], [[], undefined]);
  assert.ok(Math.abs(inside.filmBase.r - 125) <= 2 && Math.abs(inside.filmBase.b - 49) <= 2, JSON.stringify(inside.filmBase));
  // Black and white film has no colour to be told by.
  const grey = aggregateRollAnalysis([0, 1, 2].map((i) => { const frame = rim(`g${i}`, i ? other : {}, i); for (const channel of frame.channelData) channel.print.grey = .4; return frame; }), { print: true });
  assert.deepEqual(alone(grey), []);
}

// The models that share a roll's levels go by the base alone.
{
  const read = (id, r, g, b, more = {}) => ({ id, filmBase: { r, g, b, method: 'auto', confidence: 0.8, ...more }, negativeMean: 0.3 });
  const roll = [read('a', 125, 80, 49), read('b', 126, 82, 50), read('c', 124, 79, 48), read('d', 127, 80, 50), read('sea', 156, 64, 33), read('dim', 60, 38, 23)];
  assert.deepEqual(aggregateRollAnalysis(roll).frames.filter((f) => f.outlier).map((f) => f.id), ['sea', 'dim'], 'they keep them apart');
  const rim = (id, stops) => { const k = 2 ** (stops / 2.2); return read(id, 200 * k, 132 * k, 84 * k, { method: 'rebate', bare: true, confidence: .95 }); };
  const older = aggregateRollAnalysis([rim('a', 0), rim('b', -.3), rim('dark', -2), rim('c', .2)]);
  assert.deepEqual(older.frames.find((f) => f.id === 'dark').reasons, ['base-density'], 'they tell the light apart too');
  assert.ok(older.frames.every((f) => f.filmBase === older.filmBase), 'and share one base');
}

// Light-box brightness change alone is a density outlier, not a colour one.
{
  const frames = [
    { id: 'a', filmBase: { r: 216, g: 148, b: 94 } },
    { id: 'b', filmBase: { r: 214, g: 146, b: 93 } },
    { id: 'c', filmBase: { r: 218, g: 149, b: 95 } },
    { id: 'dim', filmBase: { r: 108, g: 74, b: 47 } }
  ];
  const roll = aggregateRollAnalysis(frames);
  const dim = roll.frames.find((f) => f.id === 'dim');
  assert.equal(dim.outlier, true);
  assert.deepEqual(dim.reasons, ['base-density']);
  assert.equal(roll.channelData, null, 'no channelData without per-frame analyses');
}

// Two frames cannot outvote each other; a frame without a base is still flagged.
{
  const roll = aggregateRollAnalysis([
    { id: 'a', filmBase: { r: 216, g: 148, b: 94 } },
    { id: 'b', filmBase: { r: 200, g: 170, b: 125 } }
  ]);
  assert.equal(roll.outlierCount, 0);
  const missing = aggregateRollAnalysis([
    { id: 'a', filmBase: { r: 216, g: 148, b: 94 } },
    { id: 'b', filmBase: null },
    { id: 'c', filmBase: { r: 214, g: 146, b: 93 } }
  ]);
  assert.equal(missing.frames.find((f) => f.id === 'b').outlier, true);
  assert.deepEqual(missing.frames.find((f) => f.id === 'b').reasons, ['no-base']);
  assert.deepEqual(aggregateRollAnalysis([]), { count: 0, usable: 0, filmBase: null, channelData: null, frames: [], outlierCount: 0 });
}

// A camera scan framed on the picture: no frame shows the rebate, so every base
// was read off picture content. The values are those of a 39-frame roll of
// VISION3 500T scanned with a Leica M11 (2026-11-29), where the median of the
// frames had been taken as the base and the frames that showed the film at its
// thinnest were flagged as another stock.
{
  const auto = (id, r, g, b) => ({ id, filmBase: { r, g, b, r16: r * 257, g16: g * 257, b16: b * 257, method: 'auto', confidence: 0.8 }, negativeMean: 0.3 });
  const frames = [
    auto('t1', 232, 106, 47), auto('t2', 227, 103, 52), auto('t3', 225, 98, 51), auto('t4', 231, 101, 41),
    auto('m1', 227, 93, 37), auto('m2', 214, 87, 38),
    auto('p1', 212, 76, 27), auto('p2', 210, 74, 28), auto('p3', 211, 75, 26), auto('p4', 213, 75, 27), auto('p5', 211, 76, 27),
    auto('p6', 205, 67, 18), auto('p7', 196, 81, 31), auto('p8', 183, 58, 18)
  ];
  const roll = aggregateRollAnalysis(frames);
  assert.equal(roll.usable, frames.length, JSON.stringify(roll.frames.filter((f) => f.outlier)));
  assert.equal(roll.outlierCount, 0);
  // The base comes from the thin frames, not from the middle of the roll.
  assert.ok(roll.filmBase.r >= 225 && roll.filmBase.g >= 98 && roll.filmBase.b >= 41, JSON.stringify(roll.filmBase));
  assert.ok(roll.filmBase.r <= 232 && roll.filmBase.g <= 106 && roll.filmBase.b <= 52, JSON.stringify(roll.filmBase));
  assert.equal(roll.filmBase.method, 'roll');
  assert.equal(roll.filmBase.precision, 16);
  assert.ok(Math.abs(roll.filmBase.r16 - roll.filmBase.r * 257) <= 257);

  // Another stock is brighter in one channel and darker in another: no picture
  // content turns one base into the other.
  const mixed = aggregateRollAnalysis([...frames, auto('x', 200, 170, 125)]);
  assert.equal(mixed.outlierCount, 1);
  assert.deepEqual(mixed.frames.find((f) => f.id === 'x').reasons, ['base-colour']);
  assert.ok(mixed.filmBase.r >= 225 && mixed.filmBase.b <= 52, JSON.stringify(mixed.filmBase));

  // Frames that show the film a little thinner than the roll's estimate are
  // the roll's film too.
  const thinner = aggregateRollAnalysis([...frames, auto('n1', 226, 110, 62), auto('n2', 224, 112, 64)]);
  assert.equal(thinner.outlierCount, 0, JSON.stringify(thinner.frames.filter((f) => f.outlier)));

  // Two frames of a dark tunnel show it far thinner (the readings of the same
  // day's second 500T roll, 2.4 times the roll's blue). They do not become
  // the roll's base, and they keep their own analysis: the levels of the
  // roll's denser frames would clip them.
  const tunnel = aggregateRollAnalysis([...frames, auto('n1', 224, 154, 115), auto('n2', 222, 155, 119)]);
  assert.equal(tunnel.outlierCount, 2);
  assert.deepEqual(tunnel.frames.find((f) => f.id === 'n1').reasons, ['base-colour']);
  assert.ok(tunnel.filmBase.g <= 106 && tunnel.filmBase.b <= 52, JSON.stringify(tunnel.filmBase));

  // One or two thin frames are not believed: they can be another stock. The
  // median stays the base and the thin frame is flagged, as it was.
  const single = aggregateRollAnalysis([auto('p1', 212, 76, 27), auto('p2', 210, 74, 28), auto('p3', 211, 75, 26), auto('p4', 213, 75, 27), auto('t1', 232, 106, 47)]);
  assert.equal(single.outlierCount, 1);
  assert.deepEqual(single.frames.find((f) => f.id === 't1').reasons, ['base-colour']);
  assert.ok(Math.abs(single.filmBase.r - 211) <= 2 && Math.abs(single.filmBase.g - 75) <= 1 && Math.abs(single.filmBase.b - 27) <= 1, JSON.stringify(single.filmBase));

  // Three strips read off their pictures, one of them of a lighter stock
  // (the roll-analysis smoke's fixtures): the lighter one does not become
  // the base of the other two.
  const strip = (id, r, g, b, confidence) => ({ id, filmBase: { r, g, b, method: 'auto', confidence } });
  const strips = aggregateRollAnalysis([strip('dark', 110, 70, 50, 0.841), strip('dx', 150, 100, 70, 0.85), strip('other', 140, 115, 90, 0.78)]);
  assert.equal(strips.outlierCount, 1);
  assert.deepEqual(strips.frames.find((f) => f.id === 'other').reasons, ['base-colour']);
  assert.deepEqual([strips.filmBase.r, strips.filmBase.g, strips.filmBase.b], [150, 100, 70]);
}

// With a rebate on some frames, a frame without one that reads denser and of
// another colour is picture content: it joins the roll and leaves the base to
// the rebates. A rebate of another colour is still another film, and so is a
// reading thinner than the rebates: no film is thinner than its own base.
{
  const roll = aggregateRollAnalysis([
    { id: 'a', filmBase: { r: 216, g: 148, b: 94, method: 'rebate' } },
    { id: 'b', filmBase: { r: 215, g: 149, b: 95, method: 'rebate' } },
    { id: 'c', filmBase: { r: 200, g: 120, b: 60, method: 'auto' } },
    { id: 'd', filmBase: { r: 196, g: 168, b: 128, method: 'rebate' } },
    { id: 'e', filmBase: { r: 218, g: 176, b: 140, method: 'auto' } }
  ]);
  const byId = Object.fromEntries(roll.frames.map((f) => [f.id, f]));
  assert.equal(byId.c.outlier, false);
  assert.deepEqual(byId.d.reasons, ['base-colour']);
  assert.deepEqual(byId.e.reasons, ['base-colour']);
  assert.equal(roll.usable, 3);
  assert.ok(Math.abs(roll.filmBase.r - 216) <= 2 && Math.abs(roll.filmBase.g - 148) <= 2 && Math.abs(roll.filmBase.b - 94) <= 2, JSON.stringify(roll.filmBase));
}

// Exposure mapping inverts the mid-grey response of the curve engine.
{
  for (const stops of [-1.5, -1, -0.5, -0.2, 0.2, 0.5, 0.9]) {
    const units = exposureUnitsForStops(stops);
    const response = exposureMidGreyResponse(units);
    const achieved = Math.log2(response / 0.5);
    assert.ok(Math.abs(achieved - stops) < 0.06, `${stops} stops -> ${units} units -> ${achieved.toFixed(3)} stops`);
    assert.ok(Number.isInteger(units) && Math.abs(units) <= 300);
  }
  assert.equal(exposureUnitsForStops(0), 0);
  assert.equal(exposureUnitsForStops(NaN), 0);
  assert.ok(exposureUnitsForStops(3) <= 300, 'clamped');
  assert.ok(exposureUnitsForStops(-5) >= -300, 'clamped');
}

// Settings sanitiser and the per-frame exposure contribution.
{
  const frame = sanitizeRollFrameForSettings({
    rollId: 'roll-1', locked: true, channelData: channels(3000, 60000, 0.5), offsetStops: 0.5, equalize: true, outlier: false, reasons: ['bogus', 'base-colour']
  });
  assert.equal(frame.locked, true);
  assert.equal(frame.channelData.length, 3);
  assert.equal(frame.offsetStops, 0.5);
  assert.deepEqual(frame.reasons, ['base-colour']);
  // A thinner negative (+0.5 stop brighter than the roll) inverts to a darker
  // positive, so equalising brightens it: positive units.
  assert.ok(rollFrameExposureUnits(frame) > 0, `units ${rollFrameExposureUnits(frame)}`);
  const denser = sanitizeRollFrameForSettings({ locked: true, channelData: channels(3000, 60000, 0.5), offsetStops: -0.5, equalize: true });
  assert.ok(rollFrameExposureUnits(denser) < 0);
  assert.equal(rollFrameExposureUnits({ ...frame, equalize: false }), 0);
  assert.equal(rollFrameExposureUnits({ ...frame, outlier: true }), 0);
  assert.equal(sanitizeRollFrameForSettings({ locked: true, channelData: [{}, {}, {}] }).locked, false, 'lock needs valid channelData');
  assert.equal(sanitizeRollFrameForSettings(null), null);
  assert.equal(sanitizeRollFrameForSettings({ offsetStops: 9 }).offsetStops, 3);
  // Measured for one kind of model, it says nothing to a photo that has the other.
  const printed = { ...frame, channelData: frame.channelData.map(channel => ({ ...channel, print: {} })) };
  for (const [record, own, other] of [[frame, ['neutral-axis', 'standard', 'frontier'], ['print', 'print-warm']], [printed, ['print', 'print-frontier'], ['neutral-axis', 'mono']]]) {
    for (const coreColorModel of own) assert.equal(rollFrameFor({ rollFrame: record, coreColorModel }), record, coreColorModel);
    for (const coreColorModel of other) assert.equal(rollFrameFor({ rollFrame: record, coreColorModel }), null, coreColorModel);
  }
  assert.equal(rollFrameFor({ rollFrame: null, coreColorModel: 'print' }), null);
}

console.log('rollAnalysis.test.mjs passed');

// Automatic grouping never crosses stock or manual/saved choices.
{
 const { groupAutomaticRollFrames } = await import('./rollAnalysis.js');
 const make = (id, stock = 'Gold') => ({ id, selected: true, settings: { filmType: 'color', filmEdge: { filmName: stock }, filmBase: { method: 'auto' } } });
 const items = [make('1'),make('2'),make('3'),make('4','Portra')];
 assert.equal(groupAutomaticRollFrames(items).length,1);
 assert.deepEqual(groupAutomaticRollFrames(items)[0].map(i=>i.id),['1','2','3']);
 assert.equal(groupAutomaticRollFrames(items.slice(0,2)).length,0);
 for(const flag of ['savedSettings','userEdited','isDirty']) {
   const copy=structuredClone(items);copy[0][flag]=true;assert.equal(groupAutomaticRollFrames(copy).length,0);
 }
 // Where the frames name one film, those whose edge could not be read are on it as well.
 const ids = groups => groups.map(group => group.map(i => i.id));
 assert.deepEqual(ids(groupAutomaticRollFrames([make('1', ''), make('2'), make('3', ''), make('4')])), [['1', '2', '3', '4']]);
 assert.deepEqual(ids(groupAutomaticRollFrames([make('1', ''), make('2'), make('3'), make('4'), make('5', 'Portra')])), [['2', '3', '4']]);
 // A roll that has grown is matched again as a whole, and only where somebody joined.
 const matched = [make('1'), make('2'), make('3')];
 for (const item of matched) item.settings.rollFrame = { rollId: 'roll-1' };
 const grown = [...matched, make('4')];
 assert.equal(groupAutomaticRollFrames(grown).length, 0);
 assert.deepEqual(ids(groupAutomaticRollFrames(grown, { again: true })), [['1', '2', '3', '4']]);
 assert.equal(groupAutomaticRollFrames([...matched, make('4', 'Portra')], { again: true }).length, 0);
}
