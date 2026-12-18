// Local, full-size scanner check. Files are selected in the browser and
// never copied to the site. Use a fresh page per decode to bound memory.
import assert from 'node:assert/strict';
import { basename, resolve } from 'node:path';
import { createServer } from 'vite';
import { launchStudioBrowser } from './studio-browser.mjs';

const files = process.argv.slice(2);
if (!files.length || files.some(file => !/\.dng$/i.test(file))) {
  throw new Error('Usage: node scripts/bench-scanner-blue.mjs scan.dng [scan2.dng ...]');
}

async function measure(classic) {
  const { loadRawImageData } = await import('/src/codecs/imageFileLoaders.js');
  const { pinRawColour, rawColourOf } = await import('/src/codecs/rawColour.js');
  const { quietScannerBlue } = await import('/src/silvercore/util/scannerBlue.js');
  const { detectFilmType } = await import('/src/analysis/filmTypeDetection.js');
  const file = document.querySelector('input').files[0];
  if (classic) pinRawColour(file, 'srgb');
  const start = performance.now();
  const image = await loadRawImageData(await file.arrayBuffer(), file.name, {
    requireSensor: true, sourceBlob: file, filmStats: { borderBufferPct: 10 }, sharedPlanes: true
  });
  const elapsed = Math.round(performance.now() - start);
  if (!image.__scannerNegative) throw new Error('Missing SilverFast colour negative evidence');
  const { width, height, data } = image.__image16;
  if (!(data instanceof Uint16Array) || data.length !== 4 * width * height || Math.min(width, height) < 16) {
    throw new Error('Expected a full RGBA16 scan');
  }
  // Hash a sequence of fixed-size chunk digests. Copying a small chunk
  // also works with shared planes, which WebCrypto cannot read directly.
  async function digest(withBlue) {
    const chunk = 1024 * 1024;
    const hashes = new Uint8Array(Math.ceil(data.length / chunk) * 32);
    const scratch = new Uint16Array(chunk);
    for (let i = 0; i < data.length; i += chunk) {
      const part = data.subarray(i, i + chunk);
      scratch.set(part);
      if (!withBlue) for (let j = 2; j < part.length; j += 4) scratch[j] = 0;
      const hash = await crypto.subtle.digest('SHA-256', scratch.subarray(0, part.length));
      hashes.set(new Uint8Array(hash), i / chunk * 32);
    }
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', hashes)),
      v => v.toString(16).padStart(2, '0')).join('');
  }
  const cross = i => Math.abs(data[i] - (data[i - 4] + data[i + 4]
    + data[i - 4 * width] + data[i + 4 * width]) * .25) / 257;
  const p65 = samples => {
    samples.sort((a, b) => a - b);
    return samples.length ? +samples[Math.floor(samples.length * .65)].toFixed(3) : null;
  };
  const flat = [], edge = [];
  let fine = 0;
  for (let y = Math.round(height / 8); y < height * .875; y += 16) {
    for (let x = Math.round(width / 8); x < width * .875; x += 16) {
      const i = 4 * (y * width + x);
      const green = cross(i + 1);
      if (green < 1.2) flat.push(cross(i + 2));
      if (green > 3) edge.push(cross(i + 2));
      if (data[i + 1] % 257) fine++;
    }
  }
  if (!fine) throw new Error('Green contains no values finer than 8 bits');
  const info = { width, height, mode: rawColourOf(file), film: detectFilmType(image).filmType, elapsed,
    flat: p65(flat), edge: p65(edge), samples: [flat.length, edge.length], rga: await digest(false) };
  if (classic) {
    const before = performance.now();
    info.applied = quietScannerBlue(image.__image16);
    info.filterMs = Math.round(performance.now() - before);
  }
  // Classic plus exactly one pass must match a new automatic import.
  return { ...info, rgba: await digest(true) };
}

async function sample(browser, origin, file, classic) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  try {
    await page.context().route('**/*', route => {
      const req = route.request(), url = new URL(req.url());
      if (req.method() !== 'GET' || url.origin !== origin) return route.abort();
      if (url.pathname !== '/') return route.continue();
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><input type="file">',
        headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } });
    });
    await page.goto(origin);
    await page.setInputFiles('input', resolve(file));
    return await page.evaluate(measure, classic);
  } finally {
    await page.close();
  }
}

const server = await createServer({ configFile: 'negative2positive/vite.config.js',
  server: { host: '127.0.0.1', port: 5215, strictPort: false, hmr: false }, logLevel: 'error' });
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await launchStudioBrowser();
  for (const file of files) {
    const baseline = await sample(browser, origin, file, true);
    const actual = await sample(browser, origin, file, false);
    assert.equal(baseline.mode, 'srgb');
    assert.equal(actual.mode, 'scanner');
    assert.deepEqual([actual.width, actual.height, actual.samples], [baseline.width, baseline.height, baseline.samples]);
    assert.equal(actual.rga, baseline.rga, 'red, green or alpha changed');
    assert.equal(actual.rgba, baseline.rgba, 'pipeline disagrees with one scanner pass');
    console.log(JSON.stringify({ file: basename(file), size: [actual.width, actual.height], film: actual.film,
      samples: actual.samples, flat: [baseline.flat, actual.flat], edge: [baseline.edge, actual.edge],
      applied: baseline.applied, filterMs: baseline.filterMs, decodeMs: [baseline.elapsed, actual.elapsed],
      digest: actual.rgba.slice(0, 16) }));
  }
} finally {
  await browser?.close();
  await server.close();
}
