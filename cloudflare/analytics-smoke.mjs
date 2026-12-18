// Exercise the production hostname entirely in an intercepted browser context.
// No request here may reach the public origin or publish a test page view.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
