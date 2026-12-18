// Prepare a trusted baseline from the old checkout, as in wasm/png-decode/README.md.
// Both decoders run in the same V8 process. This excludes import, WASM compile,
// network, file reading, worker transfer and UI time.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import * as pako from 'pako';
import { encodePng16Blob } from '../negative2positive/src/codecs/imageEncoders.js';
import { loadPngFile as wasm } from '../negative2positive/src/codecs/pngFileLoader.js';
import { loadPngFile as baseline } from '../output/old-png.mjs';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};

async function generate(noise) {
  const width = 2048, height = 1536;
  const data = new Uint16Array(width * height * 4);
  let seed = 123;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const signal = noise ? seed >>> 16 : i * 263 + Math.floor(i / (4 * width)) * 5;
    data[i] = i % 4 === 3 ? 65535 : signal & 65535;
  }
  return encodePng16Blob(data, width, height, pako).arrayBuffer();
}

const fixture = readFileSync('negative2positive/test-fixtures/negative-gradient-16.png');
const paths = { baseline, wasm };
for (const name of ['fixture', 'ramp', 'noise']) {
  const bytes = name === 'fixture' ? fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.byteLength)
    : await generate(name === 'noise');
  const times = { baseline: [], wasm: [] };
  let expected;
  for (let i = 0; i < 10; i++) {
    for (const type of i % 2 ? ['baseline', 'wasm'] : ['wasm', 'baseline']) {
      global.gc();
      const start = performance.now();
      const image = paths[type](bytes);
      if (i) times[type].push(performance.now() - start);
      const hash = createHash('sha256').update(image.data).update(image.__image16.data).digest('hex');
      expected ??= hash;
      assert.equal(hash, expected, name);
    }
  }
  const median = values => values.sort((a, b) => a - b)[4].toFixed(2);
  console.log(name, bytes.byteLength, 'bytes, median ms', median(times.baseline), '->', median(times.wasm), expected);
}
