// Cross-check with a native writer. Requires cc, pkg-config and libtiff-4.
// No photographer files, checkout writes or network access.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { decodeTiffBuffer } from '../negative2positive/src/codecs/tiffFileLoader.js';
import { SRGB_PROFILE } from '../negative2positive/src/silvercore/color/profiles.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const tmp = mkdtempSync(join(tmpdir(), 'nc-tiff-'));
const writer = join(tmp, 'write-scan');
const result = join(tmp, 'output.tif');
const rgb = Uint16Array.from({ length: 307 * 217 * 3 }, (_, i) => (i * 3371 + (i % 121) * 109) & 65535);
const samples = Uint16Array.from({ length: 307 * 217 * 4 }, (_, i) =>
  i % 4 === 3 ? 65535 : rgb[(i >>> 2) * 3 + i % 4]);
let checked = 0;
try {
  const flags = execFileSync('pkg-config', ['--cflags', '--libs', 'libtiff-4'], { encoding: 'utf8' });
  execFileSync('cc', ['wasm/tiff-decode/write-fixture.c', '-o', writer, ...flags.trim().split(/\s+/)]);
  for (const order of ['wb', 'wl']) for (const separate of ['0', '1']) {
    for (const tiled of ['0', '1']) {
      for (const codec of ['1', '32773', '5', '8']) {
        const args = [order, separate, tiled, codec];
        execFileSync(writer, [result, ...args, 'negative2positive/public/color/sRGB-v4.icc']);
        const scan = decodeTiffBuffer(readFileSync(result));
        const label = args.join(' ');
        assert.deepEqual(scan.__iccProfile, SRGB_PROFILE, label);
        assert.ok(samples.every((v, i) => v === scan.__image16.data[i]), 'RGB16 ' + label);
        assert.ok(samples.every((v, i) => v >>> 8 === scan.data[i]), 'mirror ' + label);
        checked++;
      }
    }
  }
  console.log(checked + ' TIFF encodings agree on every 16-bit sample, mirror and profile');
} finally {
  rmSync(tmp, { force: true, recursive: true });
}
