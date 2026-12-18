// Same DNG, same editor, three paths. Compare uncompressed PNG16 planes
// within one browser and observe the actual hand-off at the Worker boundary.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from 'vite';
import { scannerNegativeSmoke } from './scanner-negative-smoke.mjs';
import { launchStudioBrowser } from './studio-browser.mjs';
import { writeSyntheticDng, previewSizes, stubJpeg } from './perf/fixtures.mjs';
import { loadPngFile } from '../negative2positive/src/codecs/pngFileLoader.js';

globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};

async function openScan(browser, origin, file, { staged, shared }) {
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, locale: 'en',
    acceptDownloads: true, serviceWorkers: 'block' });
  page.setDefaultTimeout(60000);
  const errors = [];
  const rawModules = new Set();
  page.on('response', response => {
    const file = new URL(response.url()).pathname.split('/').pop();
    if (/^libraw(?:-threaded)?\.wasm$/.test(file)) rawModules.add(file);
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.context().route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'GET' && url.origin === origin) return route.continue();
    if (req.method() === 'GET' && url.origin === 'https://api.github.com') {
      return route.fulfill({ json: { stargazers_count: 0 }, headers: { 'access-control-allow-origin': '*' } });
    }
    errors.push(req.method() + ' ' + url.origin);
    return route.abort();
  });
  await page.addInitScript(() => {
    const original = Worker.prototype.postMessage;
    globalThis.handoffs = [];
    Worker.prototype.postMessage = function(message, ...args) {
      const inspect = message?.type === 'analyze-import' && message.width === 1600;
      const bytes = inspect ? message.rgba?.byteLength : 0;
      const result = original.call(this, message, ...args);
      if (inspect) handoffs.push({
        shared: typeof SharedArrayBuffer === 'function' && message.image16?.buffer instanceof SharedArrayBuffer,
        moved: bytes === 1600 * 1066 * 4 && message.rgba.byteLength === 0, returned: message.returnPlanes
      });
      return result;
    };
  });
  try {
    const query = 'lang=en&debug=1&twoStageMode=sequential&twoStageMinMp=' + (staged ? 1 : 'off') +
      (shared ? '' : '&sharedPlanes=0');
    await page.goto(origin + '/?' + query);
    await page.waitForFunction(() => window.__ncTwoStage && window.__ncDynamicRange);
    if (staged) await page.evaluate(() => window.__ncTwoStage.holdFullDecodes());
    await page.setInputFiles('#fileInput', file);
    await page.waitForSelector('body.studio-ready:not([data-studio-busy]):not([data-studio-detecting])');
    if (staged) {
      const before = await page.evaluate(() => window.__ncTwoStage.status());
      assert.ok(before.provisional && before.pending && before.base.scale < 1);
      // Longer than the ordinary 1.2 s hint delay. The stand-in must not
      // consume the final frame's one suggestion.
      await page.waitForTimeout(1800);
      assert.equal(await page.evaluate(() => window.__ncDynamicRange.estimate()), null);
      await page.evaluate(() => window.__ncTwoStage.releaseFullDecodes());
      await page.waitForFunction(() => window.__ncTwoStage.status().fullDecode === 'installed');
    }
    const info = await page.evaluate(() => ({
      state: window.__ncTwoStage.status(), swaps: window.__ncTwoStage.diagnostics.swaps,
      canShare: crossOriginIsolated && typeof SharedArrayBuffer === 'function', handoffs
    }));
    assert.equal(info.swaps, Number(staged));
    if (browser.browserType().name() === 'webkit' && /^27\.2(?:\.|$)/.test(browser.version())) {
      assert.deepEqual([...rawModules], ['libraw.wasm'], 'WebKit 27.2 must avoid loading the pthread build');
    }
    assert.deepEqual(info.state.base, { width: 1600, height: 1066, scale: 1 });
    assert.ok(!info.state.pending && !info.state.provisional);
    if (staged) {
      const expectShared = shared && info.canShare;
      assert.ok(info.handoffs.some(job => job.shared === expectShared && job.moved && job.returned),
        'expected private plane hand-off: ' + JSON.stringify(info.handoffs));
    }
    const summary = page.locator('#studioExportSettings summary');
    if (!await summary.isVisible()) await page.click('#exportBtn');
    const png = page.locator('.format-btn[data-format="png"]');
    if (!await png.isVisible()) await summary.click();
    await png.click();
    await page.click('.bitdepth-btn[data-bitdepth="16"]');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#exportSingleBtn')]);
    const bytes = await readFile(await download.path());
    const image = loadPngFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    assert.ok(image.__image16?.data instanceof Uint16Array);
    const digest = createHash('sha256').update(image.__image16.data).digest('hex');
    assert.deepEqual(errors, []);
    console.log(staged ? 'promoted' : 'single pass', info.handoffs, image.width, image.height, digest.slice(0, 12), [...rawModules]);
    return [image.width, image.height, digest];
  } finally { await page.close(); }
}

const dir = await mkdtemp(join(tmpdir(), 'nc-raw-transfer-'));
let server, browser;
try {
  const file = join(dir, 'stage.dng'), size = { width: 1600, height: 1066 };
  writeSyntheticDng(file, { ...size, kind: 'color', seed: 11 },
    previewSizes(size).map(p => ({ ...p, jpeg: stubJpeg(p.width, p.height) })));
  server = await createServer({ configFile: 'negative2positive/vite.config.js',
    server: { host: '127.0.0.1', port: 5213, strictPort: false, hmr: false }, logLevel: 'error' });
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await launchStudioBrowser();
  const expected = await openScan(browser, origin, file, { staged: false, shared: true });
  for (const shared of [true, false]) {
    const result = await openScan(browser, origin, file, { staged: true, shared });
    assert.deepEqual(result, expected);
  }
  console.log('RAW promotion, idle hints, sensor hand-off and PNG16 parity passed');
  await scannerNegativeSmoke(browser, origin, dir);
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}
