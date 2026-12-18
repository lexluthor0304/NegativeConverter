// Standalone Node test for the pure parts of rawFileLoader.js - run with:
// node negative2positive/src/codecs/rawFileLoader.test.mjs

import assert from 'node:assert/strict';

import {
  rawResultToRgb16,
  estimateRawDecodeBytes,
  checkRawDecodeBudget
} from './rawFileLoader.js';

// ---------------------------------------------------------------------------
// LibRaw's output shape follows outputBps: 8 -> Uint8Array of w*h*colors,
// 16 -> Uint16Array of the same sample count. Parsing the 8-bit result as
// little-endian byte pairs fused neighbouring samples into garbage.
// ---------------------------------------------------------------------------
{
  const data = new Uint8Array([10, 20, 30, 40, 50, 60]);
  const { rgb16, channels } = rawResultToRgb16({ width: 2, height: 1, colors: 3, bits: 8, data });
  assert.equal(channels, 3);
  assert.deepEqual(Array.from(rgb16), [10 * 257, 20 * 257, 30 * 257, 40 * 257, 50 * 257, 60 * 257]);
  // The old byte-pair reading would have produced this nonsense instead:
  assert.notDeepEqual(Array.from(rgb16), [10 | (20 << 8), 30 | (40 << 8), 50 | (60 << 8), 0, 0, 0]);
}

{
  // Same 8-bit payload, but with no `bits` field to lean on.
  const data = new Uint8Array([1, 2, 3, 4, 5, 6]);
  const { rgb16, channels } = rawResultToRgb16({ width: 2, height: 1, data });
  assert.equal(channels, 3);
  assert.deepEqual(Array.from(rgb16), [257, 514, 771, 1028, 1285, 1542]);
}

{
  const data = new Uint16Array([1000, 2000, 3000, 4000, 5000, 6000]);
  const { rgb16, channels } = rawResultToRgb16({ width: 2, height: 1, colors: 3, bits: 16, data });
  assert.equal(channels, 3);
  assert.equal(rgb16, data, '16-bit output is used as-is, no copy');
}

{
  // 16-bit samples delivered as raw bytes (little-endian pairs).
  const source = new Uint16Array([0x1234, 0x5678, 0x9ABC]);
  const data = new Uint8Array(source.buffer.slice(0));
  const { rgb16 } = rawResultToRgb16({ width: 1, height: 1, colors: 3, bits: 16, data });
  assert.deepEqual(Array.from(rgb16), [0x1234, 0x5678, 0x9ABC]);
}

{
  // Monochrome sensor: one colour channel.
  const data = new Uint8Array([7, 8, 9, 10]);
  const { rgb16, channels } = rawResultToRgb16({ width: 2, height: 2, colors: 1, bits: 8, data });
  assert.equal(channels, 1);
  assert.deepEqual(Array.from(rgb16), [7 * 257, 8 * 257, 9 * 257, 10 * 257]);
}

assert.throws(
  // 9 bytes for 4 pixels is not 1, 3 or 4 samples per pixel in any encoding.
  () => rawResultToRgb16({ width: 2, height: 2, data: new Uint8Array(9) }),
  (err) => err.code === 'RAW_DECODE_GARBLED'
);
assert.throws(
  () => rawResultToRgb16({ width: 2, height: 1, colors: 3, bits: 8, data: new Uint8Array(4) }),
  (err) => err.code === 'RAW_DECODE_GARBLED',
  'a truncated 8-bit payload must not be read past its end'
);
assert.throws(
  () => rawResultToRgb16({ width: 0, height: 0, data: new Uint8Array(0) }),
  (err) => err.code === 'RAW_DECODE_GARBLED'
);

// ---------------------------------------------------------------------------
// Device-memory gating: only devices that report a small budget are affected.
// ---------------------------------------------------------------------------
{
  const mp24 = { w: 6000, h: 4000 };
  const mp60 = { w: 9500, h: 6300 };

  assert.ok(estimateRawDecodeBytes(mp24.w, mp24.h) > 256 * 1024 * 1024);
  assert.ok(estimateRawDecodeBytes(mp60.w, mp60.h) > estimateRawDecodeBytes(mp24.w, mp24.h));

  // Desktop / unknown: never gated.
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, NaN).ok, true);
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, undefined).ok, true);
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, 8).ok, true);

  // 4 GB device: a 24 MP frame still loads, a 60 MP one is refused up front.
  assert.equal(checkRawDecodeBudget(mp24.w, mp24.h, 4).ok, true);
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, 4).ok, false);

  // Half-size preview of the same 60 MP frame fits again.
  assert.equal(checkRawDecodeBudget(mp60.w / 2, mp60.h / 2, 4).ok, true);

  // #258: the real RAM, when the host knows it (the desktop app's query;
  // WKWebView reports no deviceMemory), is read first. The <= 4 GiB rule stays.
  const GIB = 1024 ** 3;
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, undefined, { ramBytes: 4 * GIB }).ok, false);
  assert.equal(checkRawDecodeBudget(mp24.w, mp24.h, undefined, { ramBytes: 4 * GIB }).ok, true);
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, undefined, { ramBytes: 16 * GIB }).ok, true);
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, 4, { ramBytes: 16 * GIB }).ok, true, 'known RAM wins over deviceMemory');
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, 4, { ramBytes: null }).ok, false, 'unknown RAM keeps deviceMemory');
  assert.equal(checkRawDecodeBudget(mp60.w, mp60.h, 4, { ramBytes: 4 * GIB }).budgetBytes, checkRawDecodeBudget(mp60.w, mp60.h, 4).budgetBytes);
}

console.log('rawFileLoader.test.mjs passed');
