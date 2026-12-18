// Exercise the production hostname entirely in an intercepted browser context.
// No request here may reach the public origin or publish a test page view.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const origin = 'https://negative-converter.tokugai.com';
const src = 'https://static.cloudflareinsights.com/beacon.min.js';
const token = 'c54ec4c198244ad08a841fec699691b4';

export async function checkAnalytics(browser, pages) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const headers = { 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-opener-policy': 'same-origin' };
  const errors = [];
  const requests = [];
  const reports = [];
  let html;
  page.on('pageerror', err => errors.push(err.message));
  await context.route('**/*', async route => {
    const req = route.request();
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
      reports.push([req.url(), req.postData()]);
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  // Use the snippet from the actual built page. Skip unrelated application
  // scripts here. The conversion smoke exercises those on the local origin.
  const exercise = async (path, host = origin, automatic = '') => {
    const asset = readFileSync('build/site' + path + (path.endsWith('/') ? 'index.html' : ''), 'utf8');
    const snippets = asset.match(/<!-- Cloudflare Web Analytics -->[\s\S]*?<!-- End Cloudflare Web Analytics -->/g);
    assert.equal(snippets?.length, 1, path);
    html = '<!doctype html><body>' + snippets[0] + automatic + '</body>';
    requests.length = 0;
    await page.goto(host + path, { referer: 'https://referrer.invalid/' });
    return page.evaluate(() => ({
      isolated: crossOriginIsolated,
      beacons: [...document.querySelectorAll('script[data-cf-beacon]')].map(node =>
        [node.src, node.type, JSON.parse(node.dataset.cfBeacon).token])
    }));
  };
  try {
    for (const { pathname } of pages) {
      const result = await exercise(pathname);
      assert.ok(result.isolated);
      assert.deepEqual(result.beacons, [[src, 'module', token]], pathname);
      assert.deepEqual(requests, [src], pathname);
    }
    const injected = src + '/version';
    const auto = `<script type="module" src="${injected}" data-cf-beacon='{"token":"${token}"}'></script>`;
    assert.deepEqual((await exercise('/', origin, auto)).beacons, [[injected, 'module', token]]);
    assert.deepEqual(requests, [injected]);
    for (const host of ['http://127.0.0.1:8794', 'https://preview.invalid']) {
      assert.deepEqual((await exercise('/', host)).beacons, []);
      assert.deepEqual(requests, []);
    }
    if (process.env.NC_TEST_BEACON_FILE) {
      assert.ok(reports.some(([, body]) => JSON.parse(body).siteToken === token), 'RUM carries this site token');
      assert.ok(reports.some(([, body]) => JSON.parse(body).referrer === 'https://referrer.invalid/'), 'referral origin');
      console.log('Intercepted Web Analytics POSTs', reports.length, [...new Set(reports.map(([url]) => url))]);
    }
    assert.deepEqual(errors, []);
    console.log('Web Analytics: one module per canonical page, zone deduplication, no preview beacon');
  } finally {
    await context.close();
  }
}
