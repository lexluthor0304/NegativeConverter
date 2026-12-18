// An optional execution path for observeAxis. Only integer counters cross
// the device boundary. Curve fitting remains common to every backend.
import { collectChroma } from './tonalBalance.js';
import { createAxisStats } from './neutralAxis.js';
import { LITTLE_ENDIAN } from '../util/image16.js';

const MAX_PIXELS = 2 ** 22; // 32 MiB. 4,194,304 * 1023 still fits in a u32.
const GROUP = 128;
const RED = 3 * 4096;
const BLUE = RED + 64 * 161;
const COUNT = BLUE + 64 * 161;
const GREEN = COUNT + 64;
const LENGTH = GREEN + 64;

const code = `
@group(0) @binding(0) var<storage, read> rgba: array<vec2u>;
@group(0) @binding(1) var<storage, read_write> bins: array<atomic<u32>>;
@group(0) @binding(2) var<uniform> rect: vec4u;

@compute @workgroup_size(${GROUP})
fn collect(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= rect.w) { return; }
  let index = id.x / rect.z * rect.x + id.x % rect.z + rect.y;
  let px = rgba[index];
  if ((px.y >> 16u) == 0u) { return; }
  let r = i32(px.x & 65535u);
  let g = i32(px.x >> 16u);
  let b = i32(px.y & 65535u);
  atomicAdd(&bins[r >> 4u], 1u);
  atomicAdd(&bins[4096 + (g >> 4u)], 1u);
  atomicAdd(&bins[8192 + (b >> 4u)], 1u);
  if (min(r, min(g, b)) < 512 || max(r, max(g, b)) > 65023) { return; }
  let dr = r - g;
  let db = b - g;
  let limit10 = min(51200, 5120 + g);
  if (10 * max(abs(dr), abs(db)) > limit10 || 50 * abs(r - b) > 8 * limit10) { return; }
  let band = g >> 10u;
  let center = band * 161 + 80;
  // Signed arithmetic shift is floor division. Half steps round toward +infinity.
  atomicAdd(&bins[${RED} + center + ((dr + 32) >> 6u)], 1u);
  atomicAdd(&bins[${BLUE} + center + ((db + 32) >> 6u)], 1u);
  atomicAdd(&bins[${COUNT} + band], 1u);
  atomicAdd(&bins[${GREEN} + band], u32(g & 1023));
}`;

// Restore the high bits of each green sum in double precision. Derive the
// ordinary 256-bin fallback histogram from the same accepted pixels.
function unpack(axis, bins) {
  let offset = 0;
  for (const dest of [...axis.range, axis.red, axis.blue]) {
    for (let i = 0; i < dest.length; i++) dest[i] += bins[offset++];
  }
  for (let i = 0; i < 64; i++) {
    const count = bins[COUNT + i];
    axis.count[i] += count;
    axis.green[i] += count * i * 1024 + bins[GREEN + i];
  }
}

function finish(axis) {
  const [r, g, b] = axis.range.map(range => {
    const hist = new Uint32Array(256);
    for (let i = 0; i < range.length; i++) hist[i >> 4] += range[i];
    return hist;
  });
  axis.total = r.reduce((a, n) => a + n, 0);
  return { r, g, b, axis, total: axis.total };
}

async function collect({ device, pipeline }, { width, data }, bounds) {
  const { left, top, width: crop, height: rows } = bounds;
  const step = Math.min(rows, Math.floor(MAX_PIXELS / width));
  const buffers = [];
  const buffer = (size, usage) => {
    const result = device.createBuffer({ size, usage });
    buffers.push(result);
    return result;
  };
  const u = GPUBufferUsage;
  const axis = createAxisStats();
  device.pushErrorScope('validation');
  device.pushErrorScope('out-of-memory');
  device.pushErrorScope('internal');
  try {
    const pixels = buffer(step * width * 8, u.STORAGE | u.COPY_DST);
    const bins = buffer(LENGTH * 4, u.STORAGE | u.COPY_DST | u.COPY_SRC);
    const readback = buffer(LENGTH * 4, u.MAP_READ | u.COPY_DST);
    const rect = buffer(16, u.UNIFORM | u.COPY_DST);
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [pixels, bins, rect].map((resource, binding) => ({ binding, resource: { buffer: resource } }))
    });
    for (let y = 0; y < rows; y += step) {
      const count = Math.min(step, rows - y);
      device.queue.writeBuffer(pixels, 0, data, (top + y) * width * 4, count * width * 4);
      device.queue.writeBuffer(rect, 0, new Uint32Array([width, left, crop, count * crop]));
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(bins);
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(Math.ceil(count * crop / GROUP));
      pass.end();
      encoder.copyBufferToBuffer(bins, 0, readback, 0, LENGTH * 4);
      device.queue.submit([encoder.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      unpack(axis, new Uint32Array(readback.getMappedRange()));
      readback.unmap();
    }
    collectChroma(axis.chroma, { data, width, height: data.length / (4 * width) }, bounds);
    return finish(axis);
  } finally {
    for (const b of buffers) b.destroy();
    const errors = await Promise.all([device.popErrorScope(), device.popErrorScope(), device.popErrorScope()]);
    const error = errors.find(Boolean);
    if (error) throw error;
  }
}

// One owner per realm. Never queue photos on a busy GPU. Callers receiving
// null must run the identical CPU pass over their unchanged source.
export function createWebGpuAxis({ gpu = globalThis.navigator?.gpu, timeout = 3000, onError } = {}) {
  let closed = !gpu || !LITTLE_ENDIAN, busy = false, context = null;
  function dispose() {
    closed = true;
    const device = context?.device;
    context = null;
    device?.destroy();
  }
  async function init() {
    const adapter = await gpu.requestAdapter();
    if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter || closed) return;
    const device = await adapter.requestDevice();
    if (closed) { device.destroy(); return; }
    context = { device };
    device.lost.then(() => { closed = true; context = null; });
    const module = device.createShaderModule({ code, label: 'Negative Converter neutral axis' });
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto', compute: { module, entryPoint: 'collect' }
    });
    if (!closed) context.pipeline = pipeline;
  }
  async function run(image, bounds) {
    if (!context) await init();
    if (!context || closed) { dispose(); return null; }
    const result = await collect(context, image, bounds);
    return closed ? null : result;
  }
  async function histogram(image, bounds) {
    const { width, height, data } = image;
    const { left, top, width: cols, height: rows } = bounds;
    if (closed || busy || !(data instanceof Uint16Array) || width > MAX_PIXELS ||
        ![width, height, left, top, cols, rows].every(Number.isSafeInteger) ||
        left < 0 || top < 0 || cols < 1 || rows < 1 || cols * rows >= 2 ** 32 ||
        left + cols > width || top + rows > height || data.length !== width * height * 4) return null;
    busy = true;
    let timer;
    try {
      const expired = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Neutral axis GPU timeout')), timeout);
      });
      return await Promise.race([run(image, bounds), expired]);
    } catch (error) {
      dispose();
      onError?.(error);
      return null;
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  }
  return { histogram, dispose };
}
