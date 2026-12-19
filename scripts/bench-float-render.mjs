// CPU-only render cost from a decoded scan. Repeat the same source so
// frame generation, thumbnail selection and disk writes stay outside timing.
import { cpus } from 'node:os';
import { developFloat, measureFloat, samplePlane } from '../negative2positive/src/analysis/floatNegative.js';
import { wedge } from '../negative2positive/test-fixtures/densityWedge.mjs';
import { encodeTiffBlob } from '../negative2positive/src/codecs/imageEncoders.js';

const source = wedge('green', 'toe', { width: 6000, height: 4000, seed: 7811 });
const opts = { space: 'display-p3' };
const runs = [];
for (let index = 0; index < 6; index++) {
  const plane = { ...source, data: source.data.slice() };
  const start = performance.now();
  const plan = measureFloat(samplePlane(plane,384));
  const meter = performance.now();
  const proof = developFloat(samplePlane(plane,1200), plan, opts, { preview:true });
  const preview = performance.now();
  const pixels = developFloat(plane, plan, opts, { owned:true });
  const full = performance.now();
  const file = encodeTiffBlob(pixels,plane.width,plane.height,16,null,
    { ownedPlane:true,colorSpace:opts.space,preserveAlpha:true });
  const finish = performance.now();
  if (file.size < 144000000 || proof.length !== 1200*800*4) throw new Error('Incomplete render');
  if (index) runs.push({ meter:meter-start, preview:preview-meter, render:full-preview,
    encode:finish-full, export:finish-preview });
}
const medianMs = Object.fromEntries(Object.keys(runs[0]).map(k => [k, runs.map(r => r[k]).sort((a,b) => a-b)[2]]));
console.log(JSON.stringify({ cpu:cpus()[0].model,node:process.version,runs,medianMs },null,2));
