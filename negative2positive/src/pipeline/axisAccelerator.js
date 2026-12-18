// Run only on the serial conversion worker and on roll-owned, immutable planes.
// The first eligible frame always takes the normal CPU path. Never retain a
// photograph while probing a device or learning whether transfers pay off.
import { createWebGpuAxis } from '../silvercore/analysis/webGpuAxis.js';
import { accumulateAnalysisHistograms, analysisBoundsFor, createAnalysisHistograms } from '../silvercore/engine/ImageProcessor.js';

function matches(a, b) {
  if (!b || a.total !== b.total || a.axis.total !== b.axis.total) return false;
  const views = h => [h.r, h.g, h.b, ...h.axis.range, h.axis.red, h.axis.blue, h.axis.count, h.axis.green, h.axis.chroma];
  const actual = views(b);
  return views(a).every((bins, j) => bins.length === actual[j].length &&
    bins.every((value, i) => value === actual[j][i]));
}

async function checkDevice(gpu, now) {
  const width = 1024, height = 512;
  const data = new Uint16Array(width * height * 4);
  const steps = [32, -32, -96, 96, 5120, -5120];
  for (let i = 0; i < width * height; i++) {
    const g = i & 65535;
    const d = steps[i >> 16] ?? i * 17;
    data[i * 4] = g + d;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = g - (i % 2 ? d : 0);
    data[i * 4 + 3] = i % 31;
  }
  const image = { width, height, data };
  const rect = { left: 5, width: width - 11, top: 3, height: height - 5 };
  const warm = await gpu.histogram(image, rect);
  if (!warm) return false;
  const params = { colorModel: 'neutral-axis' };
  const cpu = () => accumulateAnalysisHistograms(image, rect, params, createAnalysisHistograms());
  if (!matches(cpu(), warm)) return false;
  const device = [], host = [];
  for (let i = 0; i < 3; i++) {
    const t = now();
    const measured = await gpu.histogram(image, rect);
    device.push(now() - t);
    const start = now();
    const reference = cpu();
    host.push(now() - start);
    if (!matches(reference, measured)) return false;
  }
  const median = times => times.sort((x, y) => x - y)[1];
  return median(device) < median(host) * 0.9;
}

export function createAxisAccelerator({
  available = Boolean(globalThis.navigator?.gpu) && !(globalThis.navigator?.deviceMemory <= 4),
  create = createWebGpuAxis, now = () => performance.now(), idleMs = 120_000
} = {}) {
  let state = available ? 'cold' : 'cpu';
  let device, idle;
  function stop(next) {
    clearTimeout(idle);
    device?.dispose();
    device = null;
    state = next;
  }
  function releaseWhenIdle() {
    clearTimeout(idle);
    idle = setTimeout(() => stop('cold'), idleMs);
  }
  async function probe() {
    try {
      device = create();
      const valid = await checkDevice(device, now);
      if (state !== 'probing') return;
      if (!valid) return stop('cpu');
      state = 'ready';
      releaseWhenIdle();
    } catch {
      stop('cpu');
    }
  }
  async function measure(image, rect) {
    clearTimeout(idle);
    state = 'busy';
    try {
      const result = await device.histogram(image, rect);
      if (state !== 'busy') return null;
      if (result) {
        state = 'ready';
        releaseWhenIdle();
        return result;
      }
    } catch { /* The caller still owns the original pixels. */ }
    stop('cpu');
    return null;
  }
  // null is synchronous: a skipped job must not yield between engine stages.
  function request(image, params) {
    if (state !== 'cold' && state !== 'ready') return null;
    if (params.colorModel !== 'neutral-axis' || params.imageType === 'positive' || params.analysisOverride) return null;
    const rect = analysisBoundsFor(image.width, image.height, params);
    if (rect.width * rect.height < 300_000 || rect.width < image.width / 2) return null;
    if (state === 'ready') return measure(image, rect);
    state = 'probing';
    idle = setTimeout(probe, 0);
    return null;
  }
  return { request, dispose: () => stop('cpu'), get status() { return state; } };
}

export const axisAccelerator = createAxisAccelerator();
