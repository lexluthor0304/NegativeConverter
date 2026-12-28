import { homePaths } from '../negative2positive/content/home-languages.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { launchStudioBrowser } from '../scripts/studio-browser.mjs';
import { preview } from 'vite';
import { checkAnalytics, checkStudioAnalytics } from './analytics-smoke.mjs';
import { checkGuideAds } from './guide-ads-smoke.mjs';
import { guidePaths } from './guide-ads.js';

const remote = process.env.NC_VERIFY_ORIGIN;
const server = remote ? null : await preview({ preview: { host: '127.0.0.1', port: 8794, strictPort: true } });
const origin = remote || 'http://127.0.0.1:8794';
const get = (path, options) => fetch(origin + path, { redirect: 'manual', ...options });
const sha = data => createHash('sha256').update(data).digest('hex');
let browser;
try {
  const map = await get('/sitemap.xml');
  assert.equal(map.status, 200, map.url + ' ' + map.headers.get('cf-ray'));
  const sitemap = await map.text();
  const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]));
  assert.ok(pages.some(page => page.pathname === '/download.html'));
  for (const { origin: canonical, pathname: path } of pages) {
    assert.equal(canonical, 'https://negative-converter.tokugai.com');
    const response = await get(path);
    if (response.status !== 200) console.error(response.url, response.headers.get('cf-ray'), (await response.text()).match(/<title>.*?<\/title>/)?.[0]);
    assert.equal(response.status, 200, path);
    const html = await response.text();
    const guide = html.includes('src="/guide-display.js"');
    if (guide) assert.ok(remote && guidePaths.includes(path), path);
    assert.equal(response.headers.get('cross-origin-embedder-policy'), guide ? 'unsafe-none' : 'require-corp');
    assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.doesNotMatch(html, /Vercel Web Analytics/);
  }
  for (const path of homePaths) {
    const response = await get(path + 'index.html?lang=test');
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), origin + path + '?lang=test');
  }
  assert.equal((await get('/missing')).status, 404);
  if (!remote) {
    // Local bindings only. Even an opt-in test must not add a production visit.
    const path = '/api/desktop-usage';
    const event = { v: 1, event: 'start', os: 'macos', channel: 'standalone', version: '1.0.0' };
    const post = (value, headers = {}) => get(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(value)
    });
    assert.equal((await get(path)).status, 405);
    const accepted = await post(event);
    assert.equal(accepted.status, 204);
    assert.equal(accepted.headers.get('cache-control'), 'no-store');
    assert.equal(accepted.headers.get('access-control-allow-origin'), null);
    assert.equal((await post({ ...event, filename: 'unused' })).status, 400);
    assert.equal((await post(event, { Origin: 'https://negative-converter.tokugai.com' })).status, 400);
    console.log('Desktop usage: local opt-in event accepted, browser and extra data rejected');
  }
  for (const path of ['/api/feedback', '/api/feedback/']) {
    const res = await get(path, { method: 'OPTIONS', headers: { origin: 'tauri://localhost' } });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'tauri://localhost');
    assert.equal((await get(path)).status, 405);
    if (!remote) {
      // Invalid JSON can never create a GitHub issue, even when the
      // developer has supplied a local binding for other tests.
      const invalid = await get(path, { method: 'POST', headers: {
        origin: 'tauri://localhost', 'content-type': 'application/json'
      }, body: '{' });
      assert.equal(invalid.headers.get('access-control-allow-origin'), 'tauri://localhost');
      assert.equal(invalid.headers.get('cache-control'), 'no-store');
      const reason = (await invalid.json()).error;
      assert.ok((invalid.status === 503 && reason === 'not_configured') ||
        (invalid.status === 400 && reason === 'invalid_body'), 'unexpected feedback response: ' + invalid.status);
    }
  }
  const site = '.cloudflare/output/v1/workers/default/assets';
  for (const file of readdirSync(site, { recursive: true })) {
    assert.ok(statSync(resolve(site, file)).size <= 25 * 1024 * 1024, file);
  }
  for (const [prefix, suffix, source] of [
    ...['migan_pipeline_v2', 'efficientvit-b1-ade20k'].map(model =>
      [model, '.onnx', '../negative2positive/src/assets/models/' + model + '.onnx']),
    ...['ort-wasm-simd-threaded', 'ort-wasm-simd-threaded.asyncify'].map(runtime =>
      [runtime, '.wasm', '../node_modules/onnxruntime-web/dist/' + runtime + '.wasm']),
  ]) {
    const file = readdirSync(site + '/assets').find(name => name.startsWith(prefix + '-') &&
      (name.endsWith(suffix + '.0') || name.endsWith(suffix)));
    assert.ok(file, prefix);
    const path = '/assets/' + file.replace(/\.0$/, '');
    const expected = readFileSync(source);
    const head = await get(path, { method: 'HEAD' });
    assert.equal(head.status, 200, path);
    assert.match(head.headers.get('cache-control'), /immutable/);
    if (suffix === '.wasm') assert.equal(head.headers.get('content-type'), 'application/wasm');
    if (file.endsWith('.0')) {
      if (!remote && head.headers.has('content-length')) assert.equal(Number(head.headers.get('content-length')), expected.length, path);
      assert.equal(head.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.equal((await get(path, { headers: { 'if-none-match': head.headers.get('etag') } })).status, 304);
    }
    const res = await get(path);
    assert.equal(res.status, 200, path);
    if (!remote && res.headers.has('content-length') && !res.headers.has('content-encoding')) {
      assert.equal(Number(res.headers.get('content-length')), expected.length, prefix);
    }
    assert.equal(sha(new Uint8Array(await res.arrayBuffer())), sha(expected), prefix);
  }
  assert.equal((await get('/assets/ort-wasm-simd-threaded.asyncify-missing.wasm')).status, 404);
  console.log('Cloudflare routes, headers, preflights, asset sizes and both model and runtime hashes passed');
  browser = await launchStudioBrowser();
  if (!remote) {
    await checkGuideAds(browser, pages);
    await checkAnalytics(browser, pages);
    await checkStudioAnalytics(browser, origin);
  }
  const page = await browser.newPage();
  const problems = [];
  const localAssets = new Set();
  page.on('response', response => {
    if (response.ok() && response.url().startsWith(origin + '/assets/')) {
      localAssets.add(new URL(response.url()).pathname.split('/').pop());
    }
  });
  page.on('pageerror', error => problems.push(error.message));
  page.on('request', req => {
    const url = new URL(req.url());
    if (remote && ['https://negative-converter.tokugai.com', 'https://cloudflareinsights.com'].includes(url.origin) &&
        url.pathname === '/cdn-cgi/rum' && req.method() === 'POST') {
      const body = req.postData() || '';
      try {
        const data = JSON.parse(body);
        if (data.siteToken === 'c54ec4c198244ad08a841fec699691b4' && typeof data.eventType === 'number' && body.length < 32768 &&
            !/negative-sample|data:image|base64/i.test(body)) {
          console.log('Cloudflare performance beacon', data.eventType, body.length);
          return;
        }
      } catch { /* Unexpected payloads fail the smoke below. */ }
    }
    if (req.method() !== 'GET' || req.url().includes('/_vercel/') || (!remote && req.url().includes('cloudflareinsights.com'))) problems.push(req.url());
  });
  await page.goto(origin);
  assert.ok(await page.evaluate(() => crossOriginIsolated && typeof SharedArrayBuffer === 'function'));
  if (!remote) {
    assert.match(await page.locator('meta[name="nc-build-id"]').getAttribute('content'), /^[0-9a-f]{16}$/);
    const cover = await page.evaluate(() => {
      const link = document.querySelector('link[rel=preload][as=image][type="image/webp"]');
      return link && {
        priority: link.fetchPriority,
        count: performance.getEntriesByName(link.href).length,
        painted: [...document.querySelectorAll('.light-table img')].some(image => image.currentSrc === link.href && image.naturalWidth > 0),
      };
    });
    assert.deepEqual(cover, { priority: 'high', count: 1, painted: true });
    assert.deepEqual([...localAssets].filter(file => /^(qrcode-|ort[.-])|\.(wasm|onnx)$/.test(file)), [],
      'Landing must not load the QR encoder, models or decoders');
  }
  await page.evaluate(() => {
    const auto = document.getElementById('importFilmTypeAuto');
    if (auto.checked) auto.click();
  });
  const fixture = remote ? 'negative-sample.jpg' : 'negative-gradient-16.png';
  await page.setInputFiles('#fileInput', '../negative2positive/test-fixtures/' + fixture);
  await page.waitForFunction(() => document.body.classList.contains('studio-ready')
    && !document.body.dataset.studioBusy && document.querySelector('#previewToolbar').style.display !== 'none',
    null, { timeout: 120000 });
  if (!remote) {
    // Exercise the built async chunks too. The development server resolves
    // classic scripts and ?url imports differently from a production build.
    assert.ok([...localAssets].some(name => /^png-decode-.*\.wasm$/.test(name)), 'local PNG decoder');
    const model = page.locator('#coreColorModelStep2');
    assert.equal(await model.inputValue(), 'print');
    await page.evaluate(() => {
      document.getElementById('recipeCode').value = 'NC1.local';
      document.getElementById('recipeQrBtn').click();
    });
    await page.waitForFunction(() => !document.getElementById('recipeQrCanvas').hidden);
    assert.ok([...localAssets].some(name => /^qrcode-.*\.js$/.test(name)), 'lazy QR encoder');
    console.log('Single station preview, deferred decoders and on-demand recipe QR passed');
    await page.evaluate(() => {
      const set = (id, value) => {
        const input = document.getElementById(id);
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      set('lensLensMakerInput', 'Nikon');
      set('lensLensModelInput', 'AF-S DX Nikkor 18-55mm f/3.5-5.6G VR');
      set('lensCameraMakerInput', 'Nikon Corporation');
      set('lensCameraModelInput', 'Nikon D7000');
      document.getElementById('lensSearchBtn').click();
    });
    await page.waitForFunction(() => !document.getElementById('lensSearchBtn').disabled);
    assert.match(await page.locator('#lensResultSelect').textContent(), /Nikkor/i);
    const files = readdirSync(site + '/assets');
    const assetPath = pattern => '/assets/' + files.find(name => pattern.test(name))?.replace(/\.0$/, '');
    const ai = await page.evaluate(async ({ semantic, repair, semanticModel, repairModel }) => {
      async function withWorker(url, fn) {
        const worker = new Worker(url, { type: 'module' });
        const request = (payload, transfers = []) => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Inference timeout: ' + url)), 60000);
          worker.onerror = event => { clearTimeout(timer); reject(new Error(event.message || url)); };
          worker.onmessage = ({ data }) => {
            if (data.ready) return;
            clearTimeout(timer);
            if (data.error) reject(new Error(data.error));
            else resolve(data);
          };
          worker.postMessage(payload, transfers);
        });
        try { return await fn(request); } finally { worker.terminate(); }
      }
      const semanticResult = await withWorker(semantic, request => request({
        image: { width: 8, height: 8, data: new Uint8ClampedArray(256).fill(128) },
        modelUrl: semanticModel, preferGpu: false,
      }));
      const modelBytes = await (await fetch(repairModel)).arrayBuffer();
      const repaired = await withWorker(repair, async request => {
        const session = await request({ id: 1, type: 'initialize', modelBytes,
          options: { prefer: 'webgpu', memoBytes: 0 } }, [modelBytes]);
        const mask = new Float32Array(512 * 512);
        mask[131328] = 1;
        const result = await request({ id: 2, type: 'run', image: new Float32Array(3 * mask.length).fill(0.5), mask, size: 512 });
        const close = await request({ id: 3, type: 'release' });
        return { provider: session.provider, threads: session.threads, count: result.output.length,
          finite: result.output.every(Number.isFinite), released: close.released };
      });
      return { labels: semanticResult.labels.length, semantic: semanticResult.provider, ...repaired };
    }, {
      semantic: assetPath(/^semanticWorker-.*\.js$/), repair: assetPath(/^aiInpaintWorker-.*\.js$/),
      semanticModel: assetPath(/^efficientvit-b1-ade20k-.*\.onnx$/),
      repairModel: assetPath(/^migan_pipeline_v2-.*\.onnx(?:\.0)?$/),
    });
    assert.equal(ai.labels, 4096);
    assert.equal(ai.semantic, 'wasm');
    if (browser.browserType().name() === 'webkit' && /^27\.2(?:\.|$)/.test(browser.version())) {
      assert.equal(ai.threads, 1, 'WebKit 27.2 must use single-threaded inference');
    }
    assert.equal(ai.count, 3 * 512 * 512);
    assert.ok(ai.finite && ai.released);
    console.log('Built inference workers', ai);
    console.log('Local PNG16, the print by default and Lensfun search passed');
  }
  assert.deepEqual(problems, []);
  console.log('Isolated, imported fixture, Studio conversion ready without photo uploads');
} finally {
  await browser?.close();
  await server?.close();
}
