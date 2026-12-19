// Isolate just the ICC transform and 8-bit mirror refresh. No decoder,
// network, rendering or export. Discard warmups and alternate the order.
import { cpus } from 'node:os';
import { P3_PROFILE } from '../negative2positive/src/silvercore/color/profiles.js';
import { normalizeScanColor } from '../negative2positive/src/silvercore/color/iccTransform.js';
const width = 6000, height = 4000;
const data = new Uint16Array(width * height * 4);
const image = { data: new Uint8ClampedArray(data.length), __image16: { width, height, data }, width, height };
const times = [[], []];
for (let round = 0; round <= 7; round++) {
  for (const mode of round % 2 ? [1, 0] : [0, 1]) {
    for (let i = 0; i < data.length; i += 4) {
      const t = (i >>> 2) % width;
      data[i] = t * 10;
      data[i + 1] = t * 5;
      data[i + 2] = t * 2;
      data[i + 3] = 65535;
    }
    image.__iccProfile = P3_PROFILE;
    delete image.__scannerNegative;
    const start = performance.now();
    await normalizeScanColor(image, null, Boolean(mode));
    if (round) times[mode].push(performance.now() - start);
  }
}
console.log(JSON.stringify({
  cpu: cpus()[0].model, node: process.version, width, height,
  measurements: times.map((ms, i) => ({
    mode: i ? 'channels' : 'icc', ms, medianMs: [...ms].sort((a, b) => a - b)[3],
  })),
}, null, 2));
