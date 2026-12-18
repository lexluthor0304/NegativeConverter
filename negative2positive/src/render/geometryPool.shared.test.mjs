// Geometry pool with a shared base (#264 Part A phase 2): the bands read the
// base's rows through views of its shared 16-bit plane and write their 16-bit
// rows into the shared output in place, so neither 16-bit plane is copied on
// the main thread; index plans derive their 8-bit output rows in the worker
// when the base's 8-bit plane is its 16-bit one >>> 8. The output equals the
// synchronous core byte for byte and is marked derived; the base is only read.
// A display level's bands (#249, R2-003) read such views too and copy nothing.
import assert from 'node:assert/strict';

globalThis.ImageData = class ImageData {
  constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
};
const { planGeometry, renderGeometry } = await import('../pipeline/imageGeometry.js');
const { createGeometryPool, runGeometryBand } = await import('./geometryPool.js');
const { isSharedPlane, markDerivedEightBit, hasDerivedEightBit, hashPlane, configurePlaneGuard, planeGuardReport } = await import('../runtime/crossOriginIsolation.js');

configurePlaneGuard({ enabled: true });
const isolated = Object.getOwnPropertyDescriptor(globalThis, 'crossOriginIsolated');
Object.defineProperty(globalThis, 'crossOriginIsolated', { value: true, configurable: true, writable: true });

function makeSource(width, height, { shared = true, derived = true } = {}) {
  let s = 7;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s; };
  const data16 = shared ? new Uint16Array(new SharedArrayBuffer(width * height * 8)) : new Uint16Array(width * height * 4);
  for (let i = 0; i < data16.length; i++) data16[i] = (i & 3) === 3 ? 65535 : rnd() % 65536;
  const image = new ImageData(Uint8ClampedArray.from(data16, (v) => v >>> 8), width, height);
  image.__image16 = { width, height, data: data16 };
  if (derived) markDerivedEightBit(image);
  return image;
}
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

const posted = [];
function workerFactory() {
  const worker = {
    postMessage(message, transfers) {
      // A shared buffer in a transfer list would throw here, as in a browser.
      const copy = structuredClone(message, { transfer: transfers });
      // Sizes as posted: a level band hands its rows' buffers back (R2-003).
      posted.push({
        src: copy.src, out16: Boolean(copy.out16), transfers: transfers.length, levelOnly: Boolean(copy.levelOnly),
        bytes: (copy.src.data8?.byteLength || 0) + (copy.src.data16?.byteLength || 0)
      });
      setTimeout(() => {
        const { payload, transfers: back } = runGeometryBand(copy);
        worker.onmessage?.({ data: structuredClone(payload, { transfer: back }) });
      }, 1);
    },
    terminate() {}
  };
  return worker;
}

const W = 311, H = 197;
const geometries = {
  crop: { cropRegion: { left: 20, top: 11, width: 240, height: 150 } },
  'rotate 90 + mirror': { rotationAngle: 90, mirrored: true },
  'fine rotation + crop': { rotationAngle: 2.7, cropRegion: { left: 30, top: 20, width: 200, height: 120 } }
};
for (const derived of [true, false]) {
  for (const [name, geometry] of Object.entries(geometries)) {
    const base = makeSource(W, H, { derived });
    const baseHash = hashPlane(base.__image16.data);
    const plan = planGeometry(base, geometry);
    const expected = renderGeometry(makeSource(W, H, { shared: false, derived }), plan);
    posted.length = 0;
    const pool = createGeometryPool({ workerFactory, workersSupported: true, size: 3 });
    const output = await pool.render(base, plan, { bands: 4, shared: true });
    const label = `${name}${derived ? '' : ' (8-bit not derived)'}`;
    assert.ok(isSharedPlane(output.__image16.data), `${label}: shared output`);
    assert.ok(bytes(output.__image16.data).equals(bytes(expected.__image16.data)), `${label}: 16-bit`);
    assert.ok(bytes(output.data).equals(bytes(expected.data)), `${label}: 8-bit`);
    assert.equal(hasDerivedEightBit(output), derived, `${label}: derived mark`);
    assert.equal(hashPlane(base.__image16.data), baseHash, `${label}: the base was only read`);
    assert.ok(posted.length >= 2);
    for (const band of posted) {
      assert.ok(band.src.shared16 && !band.src.data16, `${label}: the band read a view of the base`);
      assert.ok(band.out16, `${label}: the band wrote into the shared output`);
      if (plan.kind === 'index') assert.equal(Boolean(band.src.data8), !derived, `${label}: 8-bit rows ${derived ? 'derived' : 'copied'}`);
      assert.equal(band.transfers, band.src.data8 ? 1 : 0);
    }
    assert.equal(pool.counters.copiedBytes, posted.reduce((sum, band) => sum + band.bytes, 0),
      `${label}: only 8-bit rows that are not derived are copied here`);
    pool.dispose();
  }
}

// A plain base in a pool asked for a shared output: bands are sliced as
// before; the output plane is shared and the bytes are the same.
{
  const base = makeSource(W, H, { shared: false });
  const plan = planGeometry(base, geometries.crop);
  posted.length = 0;
  const pool = createGeometryPool({ workerFactory, workersSupported: true, size: 2 });
  const output = await pool.render(base, plan, { bands: 3, shared: true });
  assert.ok(isSharedPlane(output.__image16.data));
  assert.ok(bytes(output.__image16.data).equals(bytes(renderGeometry(base, plan).__image16.data)));
  assert.ok(posted.every((band) => band.src.data16 && !band.out16), 'a plain base is sliced');
  pool.dispose();
}

// The display level of a shared frame (#248 levels, #264): shared too, from
// the pool's bands and from the level builder, with the same samples as a
// plain one; a plain frame keeps a plain level.
{
  const { buildDisplayLevel } = await import('./displayPreview.js');
  const big = { crop: { cropRegion: { left: 10, top: 6, width: 2600, height: 1500 } } };
  const base = makeSource(2800, 1700);
  const plan = planGeometry(base, big.crop);
  const pool = createGeometryPool({ workerFactory, workersSupported: true, size: 2 });
  const output = await pool.render(base, plan, { bands: 2, level: 2, shared: true });
  const level = output.__displayLevel;
  assert.ok(level && isSharedPlane(level.__image16.data), 'the pool builds a shared level for a shared frame');
  const plainLevel = buildDisplayLevel(renderGeometry(makeSource(2800, 1700, { shared: false }), plan), 2);
  assert.ok(!isSharedPlane(plainLevel.__image16.data), 'a plain frame gets a plain level');
  assert.ok(bytes(level.__image16.data).equals(bytes(plainLevel.__image16.data)), 'the same level samples');
  const built = buildDisplayLevel(output, 2);
  assert.ok(isSharedPlane(built.__image16.data), 'the level builder shares the level of a shared frame');
  assert.ok(bytes(built.__image16.data).equals(bytes(plainLevel.__image16.data)));
  pool.dispose();
}

// A display level (#249) of a shared base (R2-003): its bands read views of
// the base and send back their level rows, so nothing is copied here, for
// index and bilinear plans whether or not the 8-bit plane is derived (the
// level of a 16-bit frame reads its 16-bit rows only); the level is the one
// a plain base gives, and the base is only read. A plain base in the same
// pool is copied, band by band.
{
  const { buildDisplayLevel } = await import('./displayPreview.js');
  for (const derived of [true, false]) {
    for (const [name, geometry] of Object.entries(geometries)) {
      const base = makeSource(W, H, { derived });
      const baseHash = hashPlane(base.__image16.data);
      const plan = planGeometry(base, geometry);
      const plain = makeSource(W, H, { shared: false, derived });
      const expected = buildDisplayLevel(renderGeometry(plain, plan), 2);
      const label = `level, ${name}${derived ? '' : ' (8-bit not derived)'}`;
      posted.length = 0;
      const pool = createGeometryPool({ workerFactory, workersSupported: true, size: 3 });
      const level = await pool.renderDisplayLevel(base, plan, { k: 2 });
      assert.ok(bytes(level.__image16.data).equals(bytes(expected.__image16.data)), `${label}: the plain base's level`);
      assert.equal(hashPlane(base.__image16.data), baseHash, `${label}: the base was only read`);
      assert.ok(posted.length >= 2 && posted.every(band => band.levelOnly), `${label}: level bands`);
      for (const band of posted) {
        assert.ok(band.src.shared16 && !band.src.data16 && !band.src.data8, `${label}: a view, no rows`);
        assert.equal(band.transfers, 0);
      }
      assert.equal(pool.counters.copiedBytes, 0, `${label}: no copies on this thread`);
      posted.length = 0;
      const copied = await pool.renderDisplayLevel(plain, plan, { k: 2 });
      assert.ok(bytes(copied.__image16.data).equals(bytes(expected.__image16.data)), `${label}: plain base`);
      assert.ok(posted.every(band => band.src.data16 && !band.src.shared16 && !band.src.data8), `${label}: a plain base's 16-bit rows are copied`);
      assert.equal(pool.counters.copiedBytes, posted.reduce((sum, band) => sum + band.bytes, 0));
      pool.dispose();
    }
  }
}

// A quarter-turn band reads through all source rows. It must not allocate a
// whole source-sized mirror per worker. Exercise aligned and scalar reads,
// non-opaque alpha, subsampling and the opaque clamp of an index crop.
for (const offset of [0, 2]) {
  const width = 53, height = 31, length = width * height * 4;
  const data16 = new Uint16Array(new SharedArrayBuffer(length * 2 + offset), offset, length);
  for (let i = 0; i < length; i++) data16[i] = (i * 17689 + 505) & 0xffff;
  const source = new ImageData(Uint8ClampedArray.from(data16, value => value >>> 8), width, height);
  source.__image16 = { data: data16, width, height };
  const src = { x: 0, y: 0, width, height, needs8: true, derive8: true,
    shared16: { buffer: data16.buffer, byteOffset: offset, length } };
  for (const [geometry, step] of [
    [{ rotationAngle: 90 }, 1],
    [{ rotationAngle: -90, mirrored: true }, 1],
    [{ rotationAngle: 180 }, 2],
    [{ cropRegion: { top: 2, left: 4, width: 22, height: 16 } }, 1]
  ]) {
    const plan = planGeometry(source, geometry, { step });
    const expected = renderGeometry(source, plan);
    const Type = globalThis.Uint8ClampedArray;
    const allocations = [];
    let result;
    try {
      globalThis.Uint8ClampedArray = new Proxy(Type, {
        construct(target, args) {
          const view = Reflect.construct(target, args);
          allocations.push(view.byteLength);
          return view;
        }
      });
      result = runGeometryBand({ src, id: 7, plan, y0: 2, y1: 5 }).payload;
    } finally {
      globalThis.Uint8ClampedArray = Type;
    }
    const row = plan.outWidth * 4;
    assert.deepEqual(allocations, [3 * row], 'only the output band allocates an 8-bit array');
    assert.deepEqual(result.data8, expected.data.subarray(2 * row, 5 * row));
    assert.deepEqual(result.data16, expected.__image16.data.subarray(2 * row, 5 * row));
  }
}

// Transferred band buffers from a large crop are private after assembly.
// A shared base, a final output or a live plane must never go to the sink.
{
  const { configurePlaneRelease, setLiveReferenceProbe } = await import('../runtime/planeRelease.js');
  const released = [];
  const width = 4096, height = 2049;
  const data16 = new Uint16Array(new SharedArrayBuffer(width * height * 8));
  const source = new ImageData(new Uint8ClampedArray(width * height * 4), width, height);
  source.__image16 = { width, height, data: data16 };
  data16.fill(0xfffa);
  source.data.fill(255);
  markDerivedEightBit(source);
  const plan = planGeometry(source, { cropRegion: { top: 1, left: 0, width, height: height - 1 } });
  const pool = createGeometryPool({ workerFactory, workersSupported: true, size: 2 });
  configurePlaneRelease({ engine: 'chromium', workerFactory: () => ({
    postMessage(_, buffers) {
      released.push(...buffers);
      structuredClone(null, { transfer: buffers });
      queueMicrotask(() => this.onmessage());
    },
    terminate() {}
  }) });
  setLiveReferenceProbe(() => new Set([source.data.buffer, data16.buffer]));
  try {
    const result = await pool.render(source, plan, { shared: true, bands: 4 });
    assert.equal(released.length, 4);
    assert.ok(released.every(buffer => buffer instanceof ArrayBuffer && !buffer.byteLength));
    assert.equal(result.data.byteLength, 32 << 20);
    assert.equal(result.data.at(-1), 255);
    assert.ok(isSharedPlane(result.__image16.data));
    assert.equal(result.__image16.data.at(-1), 0xfffa);
    assert.equal(source.data.at(-1), 255);
    assert.equal(data16.at(-1), 0xfffa);
  } finally {
    configurePlaneRelease();
    setLiveReferenceProbe(null);
    pool.dispose();
  }
}

assert.equal(planeGuardReport().violations.length, 0);
if (isolated) Object.defineProperty(globalThis, 'crossOriginIsolated', isolated);
else delete globalThis.crossOriginIsolated;
configurePlaneGuard({ enabled: null });
console.log('geometry pool: a shared base is read through views and the shared output written in place');
