// Exercise the production hostname entirely in an intercepted browser context.
// No request here may reach the public origin or publish a test page view.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeSyntheticDng } from '../scripts/perf/fixtures.mjs';

const origin = 'https://negative-converter.tokugai.com';
const referral = 'https://referrer.invalid/';
const src = 'https://static.cloudflareinsights.com/beacon.min.js';
const token = 'c54ec4c198244ad08a841fec699691b4';

export async function checkAnalytics(browser, pages) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const headers = { 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-opener-policy': 'same-origin' };
  const errors = [];
  const requests = [];
  const reports = [];
  const expectedViews = [];
  let html;
  page.on('pageerror', err => errors.push(err.message));
  await context.route('**/*', async route => {
    const req = route.request();
    if (req.url() === referral + 'photos') {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><a>Open Studio</a>' });
    }
    if (req.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: html, headers });
    }
    if (req.url().startsWith(src)) {
      requests.push(req.url());
      const body = process.env.NC_TEST_BEACON_FILE ? readFileSync(process.env.NC_TEST_BEACON_FILE)
        : 'window.loadedBeacon = true;';
      return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body });
    }
    if (req.method() === 'POST') {
      reports.push({ url: req.url(), body: req.postData(), type: req.resourceType() });
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  // Use the snippet from the actual built page. Skip unrelated application
  // scripts here. The conversion smoke exercises those on the local origin.
  const exercise = async (path, host = origin, automatic = '', navigation = 'click') => {
    const asset = readFileSync('build/site' + path + (path.endsWith('/') ? 'index.html' : ''), 'utf8');
    const snippets = asset.match(/<!-- Cloudflare Web Analytics -->[\s\S]*?<!-- End Cloudflare Web Analytics -->/g);
    assert.equal(snippets?.length, 1, path);
    html = '<!doctype html><body>' + snippets[0] + automatic + '</body>';
    requests.length = 0;
    if (navigation === 'click') {
      // Actual cross-site click. Privacy protections can withhold the origin.
      await page.goto(referral + 'photos');
      await page.locator('a').evaluate((link, url) => { link.href = url; }, host + path);
      await Promise.all([page.waitForURL(host + path, { waitUntil: 'load' }), page.locator('a').click()]);
    } else {
      await page.goto(host + path, navigation === 'referral' ? { referer: referral } : {});
    }
    const result = await page.evaluate(() => ({
      isolated: crossOriginIsolated, referrer: document.referrer,
      beacons: [...document.querySelectorAll('script[data-cf-beacon]')].map(node =>
        [node.src, node.type, JSON.parse(node.dataset.cfBeacon).token])
    }));
    if (host === origin) {
      assert.ok(['', referral].includes(result.referrer));
      expectedViews.push([host + path, result.referrer]);
    }
    return result;
  };
  try {
    for (const { pathname } of pages) {
      const result = await exercise(pathname);
      assert.ok(result.isolated);
      assert.deepEqual(result.beacons, [[src, 'module', token]], pathname);
      assert.deepEqual(requests, [src], pathname);
    }
    // Also require one known referral and one direct visit even in
    // engines that strip the origin on the clicks above.
    assert.equal((await exercise('/', origin, '', 'referral')).referrer, referral);
    assert.equal((await exercise('/', origin, '', 'direct')).referrer, '');
    const injected = src + '/version';
    const auto = `<script type="module" src="${injected}" data-cf-beacon='{"token":"${token}"}'></script>`;
    assert.deepEqual((await exercise('/', origin, auto)).beacons, [[injected, 'module', token]]);
    assert.deepEqual(requests, [injected]);
    for (const host of ['http://127.0.0.1:8794', 'https://preview.invalid']) {
      assert.deepEqual((await exercise('/', host)).beacons, []);
      assert.deepEqual(requests, []);
    }
    if (process.env.NC_TEST_BEACON_FILE) {
      // The beacon may post Web Vitals separately on page hide. Check
      // navigations (Load = 1) explicitly instead of counting all requests.
      const events = reports.map(({ url, body, type }) => {
        assert.ok(['https://cloudflareinsights.com', origin].includes(new URL(url).origin));
        assert.equal(new URL(url).pathname, '/cdn-cgi/rum');
        // WebKit does not expose a body for sendBeacon during page hide.
        // All Load reports must still be visible and uniquely accounted for.
        if (body === null && type === 'beacon') return null;
        const event = JSON.parse(body);
        assert.equal(event.siteToken, token);
        return event;
      });
      const views = events.filter(event => event?.eventType === 1);
      assert.deepEqual(views.map(view => [view.location, view.referrer || '']).sort(), expectedViews.sort());
      assert.ok(views.every(view => view.pageloadId));
      assert.equal(new Set(views.map(view => view.pageloadId)).size, expectedViews.length);
      console.log('Intercepted Web Analytics:', views.length, 'page loads,', events.length - views.length, 'additional reports');
    }
    assert.deepEqual(errors, []);
    console.log('Web Analytics: one module per canonical page, zone deduplication, no preview beacon');
  } finally {
    await context.close();
  }
}

// Replay the complete app with its actual response headers. Intercept every
// request, including workers, before opening the production-shaped URL.
// Serve application bytes only from the local Cloudflare preview.
export async function checkStudioAnalytics(browser, previewOrigin) {
  if (!process.env.NC_TEST_BEACON_FILE) return;
  assert.equal(new URL(previewOrigin).hostname, '127.0.0.1');
  await exerciseImport(browser, previewOrigin, {
    name: 'local-photo-23471.png', mimeType: 'image/png',
    buffer: readFileSync('../negative2positive/test-fixtures/negative-gradient-16.png')
  });
  const dir = mkdtempSync(join(tmpdir(), 'nc-analytics-'));
  try {
    const name = 'local-raw-78351.dng';
    const path = join(dir, name);
    writeSyntheticDng(path, { width: 1600, height: 1066, kind: 'color', seed: 11 });
    await exerciseImport(browser, previewOrigin, {
      name, mimeType: 'image/x-adobe-dng', buffer: readFileSync(path)
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function exerciseImport(browser, previewOrigin, file) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const reports = [], unexpected = [];
  const privateName = file.name.split('.')[0];
  const modules = new Set();
  let scripts = 0;
  page.on('pageerror', error => unexpected.push(error.message));
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'POST' && url.pathname === '/cdn-cgi/rum'
        && [origin, 'https://cloudflareinsights.com'].includes(url.origin)) {
      reports.push({ body: req.postData(), type: req.resourceType() });
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': origin } });
    }
    if (req.method() === 'GET' && url.href === src) {
      scripts++;
      return route.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' },
        body: readFileSync(process.env.NC_TEST_BEACON_FILE) });
    }
    // WebKit also routes document-local Blob URLs through this callback.
    if (url.protocol === 'blob:' && url.origin === origin) return route.continue();
    if (req.method() === 'GET' && url.origin === origin && url.protocol === 'https:' && !url.href.includes(privateName)) {
      const response = await context.request.get(previewOrigin + url.pathname + url.search, { maxRedirects: 0 });
      if (response.ok() && /^\/assets\/libraw-.*\.wasm$/.test(url.pathname)) modules.add(url.pathname);
      return route.fulfill({ response });
    }
    if (req.method() === 'GET' && url.href === 'https://api.github.com/repos/lexluthor0304/NegativeConverter') {
      return route.fulfill({ json: { stargazers_count: 0 }, headers: { 'access-control-allow-origin': '*' } });
    }
    unexpected.push(req.method() + ' ' + url.origin);
    return route.abort();
  });
  try {
    await page.goto(origin + '/');
    assert.ok(await page.evaluate(() => crossOriginIsolated));
    await page.setInputFiles('#fileInput', file);
    await page.waitForSelector('body.studio-ready:not([data-studio-busy])', { timeout: 90000 });
    await page.goto('about:blank');
    if (file.name.endsWith('.dng')) {
      assert.ok(modules.size, 'Studio must actually decode the DNG with a packaged LibRaw module');
      if (browser.browserType().name() === 'webkit' && /^27\.2(?:\.|$)/.test(browser.version())) {
        assert.ok([...modules].every(path => !path.includes('libraw-threaded-')), 'WebKit 27.2 must use single-threaded LibRaw');
      }
      console.log('Packaged RAW decoder', [...modules]);
    } else assert.equal(modules.size, 0);
    assert.deepEqual(unexpected, []);
    assert.equal(scripts, 1);
    let views = 0;
    for (const { body, type } of reports) {
      if (body === null && type === 'beacon') continue;
      assert.ok(body && body.length < 32768 && !body.includes(privateName) && !/data:image|base64|blob:/i.test(body),
        'the analytics request must not contain an image or its local name');
      const event = JSON.parse(body);
      assert.equal(event.siteToken, token);
      if (event.eventType === 1) views++;
    }
    assert.equal(views, 1, 'importing a scan must not create an additional page view');
    console.log('Full Studio build: one analytics script and one page view across a local import', file.mimeType);
  } finally {
    await context.close();
  }
}
