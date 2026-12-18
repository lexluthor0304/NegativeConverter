import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { checkPortableAssets, containsBuildPath } from './portable-assets.mjs';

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

const root = resolve(import.meta.dirname, '../negative2positive');
for (const folder of ['src/workers', 'public/codecs', 'vendor/lensfun-wasm/dist', 'vendor/libraw-wasm/dist']) {
  checkPortableAssets(resolve(root, folder));
}
console.log('Local build paths and hostnames absent from packaged codecs');
