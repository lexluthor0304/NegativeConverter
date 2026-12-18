import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { checkPortableAssets, containsBuildPath, portableSourcePath } from './portable-assets.mjs';
import { normalizeSourcePath } from './perf/lib/sourcemap.mjs';

for (const example of [
  '/Users/camera/.cargo/src/codec.rs', 'C:\\Users\\studio\\opencv.cpp',
  'C:\\\\Users\\\\studio\\\\opencv.cpp', '/home/camera/build/codec.rs', '/private/var/folders/test/checkout'
]) {
  assert.equal(containsBuildPath(Buffer.from('\0asm\x01\0' + example + '\0')), true);
}
assert.equal(containsBuildPath(Buffer.from('built: today on host.local (arm64)'), true), true);
assert.equal(containsBuildPath(Buffer.from('built: today (arm64)'), true), false);
assert.equal(containsBuildPath(Buffer.from('/home/runner/work/opencv /home/web_user/file')), false);
assert.equal(containsBuildPath(Buffer.from('/home/runner/work/opencv /home/camera/file')), true);

for (const [source, expected] of [
  ['../../src/app/main.js', 'negative2positive/src/app/main.js'],
  ['../../../../Users/camera/repo/negative2positive/src/app/main.js', 'negative2positive/src/app/main.js'],
  ['../wt-a/negative2positive/src/workers/analysis.js', 'negative2positive/src/workers/analysis.js'],
  ['C:\\Users\\studio\\shared\\node_modules\\pkg\\src\\worker.js', 'node_modules/pkg/src/worker.js'],
  ['../../download.html?html-proxy&index=2.js', 'negative2positive/download.html?html-proxy&index=2.js'],
  ['../vendor/libraw-wasm/dist/libraw.js', 'negative2positive/vendor/libraw-wasm/dist/libraw.js'],
]) {
  const mapped = portableSourcePath(source);
  assert.equal(mapped, expected);
  assert.equal(containsBuildPath(Buffer.from(mapped)), false);
  if (expected.includes('/src/')) assert.equal(normalizeSourcePath(mapped), normalizeSourcePath(source));
}
assert.equal(normalizeSourcePath(portableSourcePath('../../../../Users/camera/repo/negative2positive/src/app/main.js')), 'src/app/main.js');
assert.equal(containsBuildPath(Buffer.from(portableSourcePath('/Users/camera/private.js'))), true);

const root = resolve(import.meta.dirname, '../negative2positive');
for (const folder of ['src/workers', 'public/codecs', 'vendor/lensfun-wasm/dist', 'vendor/libraw-wasm/dist']) {
  checkPortableAssets(resolve(root, folder));
}
console.log('Local build paths and hostnames absent from packaged codecs');
