// A camera-colour decode ends with the chroma pass (rawPostDecode.js, step
// 4b); every other decode keeps its bytes.
import assert from 'node:assert/strict';
import { runRawPostDecode } from './rawPostDecode.js';

const W = 96, H = 64;
let seed = 3;
const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
function source() {
  const data = new Uint16Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const level = 9000 + 6000 * ((i % W) / W);
    data[i * 3] = level * 1.8; data[i * 3 + 1] = level; data[i * 3 + 2] = level * 0.3 * (0.6 + 0.8 * random());
  }
  return { width: W, height: H, bits: 16, colors: 3, data };
}
const options = { suppressSensorDefects: false, filmStats: null };
seed = 3; const plain = runRawPostDecode(source(), options);
seed = 3; const again = runRawPostDecode(source(), { ...options, cameraColour: false });
seed = 3; const camera = runRawPostDecode(source(), { ...options, cameraColour: true });
assert.deepEqual(again.rgba16, plain.rgba16, 'an sRGB decode keeps its bytes');
let green = 0, blue = 0;
const spread = plane => { let sum = 0; for (let i = 1; i < W * H; i++) if (i % W) sum += Math.abs(plane[i * 4 + 2] - plane[(i - 1) * 4 + 2]); return sum; };
for (let i = 0; i < W * H; i++) { if (camera.rgba16[i * 4 + 1] !== plain.rgba16[i * 4 + 1]) green++; if (camera.rgba16[i * 4 + 2] !== plain.rgba16[i * 4 + 2]) blue++; }
assert.equal(green, 0, 'green is the same');
assert.ok(blue > W * H * 0.9 && spread(camera.rgba16) < spread(plain.rgba16) * 0.4, 'blue is quieted');
// The 8-bit mirror is made from the quieted plane.
for (let i = 0; i < W * H * 4; i += 37) assert.equal(camera.rgba8[i], camera.rgba16[i] >>> 8);
console.log('rawPostDecode: the chroma pass runs on camera-colour decodes only');
