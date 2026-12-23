// Exercise the actual bundled Worker locally with synthetic edge metadata.
// Intercept every browser request. Never load, click or count a live ad.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Miniflare } from 'miniflare';
import { guidePaths, eligiblePage } from './guide-ads.js';

const origin = 'https://negative-converter.tokugai.com';
const adUrl = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-1069480025527043';
const beacon = 'https://static.cloudflareinsights.com/beacon.min.js';
const display = '<script type="module" src="/guide-display.js"></script>';
const studioDisplay = '<script type="module" src="/studio-display.js"></script>';
const shots = process.env.NC_GUIDE_SCREENSHOTS;

function createEdge() {
  const root = resolve('.cloudflare/output/v1/workers/default');
  const config = JSON.parse(readFileSync(root + '/worker.config.json'));
  const mainModule = config.manifest.mainModule;
  const modulesRoot = root + '/bundle';
  const contents = readFileSync(modulesRoot + '/' + mainModule, 'utf8');
  // No public route matching, secrets or remote services. Use the built
  // asset router including runWorkerFirst and the site's real _headers.
  return new Miniflare({
    cf: false, logRequests: false,
    workers: [{
      config: {
        ...config, triggers: [], env: { ASSETS: config.env.ASSETS },
        assets: { ...config.assets, directory: root + '/assets', hasUserWorker: true },
        manifest: { mainModule, modulesRoot, modules: { [mainModule]: { type: 'esm', contents } } },
      },
      dev: { outboundService: { type: 'fetcher', handler: () => new Response(null, { status: 503 }) } },
    }],
  });
}

async function checkRoutes(edge, pages) {
  const article = origin + '/guide.html';
  const get = (url, country = 'JP', options = {}) => edge.dispatchFetch(url, { cf: { country }, ...options });
  const expect = async (response, enabled, name, studio = false) => {
    assert.equal(response.status, 200, name);
    assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin', name);
    assert.equal(response.headers.get('cross-origin-embedder-policy'), enabled ? 'unsafe-none' : 'require-corp', name);
    const body = await response.text();
    assert.equal(body.split(display).length - 1, enabled ? 1 : 0, name);
    assert.equal(body.split(studioDisplay).length - 1, studio ? 1 : 0, name);
    if (studio) {
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.doesNotMatch(response.headers.get('permissions-policy') || '', /camera=\(\)/);
    }
    assert.doesNotMatch(body, /amp-ad|ampproject\.org|adsbygoogle|googlesyndication|6608793497/);
    if (!enabled) return;
    assert.ok(body.indexOf('</footer>') < body.indexOf(display));
    assert.match(response.headers.get('permissions-policy'), /camera=\(\)/);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('etag'), null);
  };
  assert.equal(new Set(guidePaths).size, 10);
  for (const path of guidePaths) assert.ok(pages.some(p => p.pathname === path));
  for (const page of pages) await expect(await get(page.href), guidePaths.includes(page.pathname), page.pathname, page.pathname === '/');
  await expect(await get(origin + '/?lang=zh'), false, 'localized Studio', true);
  await expect(await get(origin + '/', 'DE'), false, 'Studio region');
  await expect(await get(origin + '/', 'JP', { headers: { 'Sec-GPC': '1' } }), false, 'Studio privacy');
  await expect(await get('https://example.invalid/'), false, 'Studio preview');
  for (const country of ['DE', 'GB', 'CH', 'NO', 'IE', 'IS', 'LI', 'FR', 'XX', 'T1']) {
    await expect(await get(article, country), false, country);
  }
  for (const country of [undefined, null, '', 'jP', 'T1', 'XX', 'ZZ']) {
    assert.equal(eligiblePage({ url: article, cf: { country }, headers: new Headers() }), false);
  }
  for (const headers of [{ 'Sec-GPC': '1' }, { DNT: '1' }, { 'Save-Data': 'on' }, { 'Sec-Fetch-Dest': 'iframe' }]) {
    await expect(await get(article, 'JP', { headers }), false, JSON.stringify(headers));
  }
  await expect(await get('https://example.invalid/guide.html'), false, 'preview');
  await expect(await get(article + '?utm_source=test', 'US', { headers: { 'If-None-Match': '*' } }), true, 'query');
  const desktop = {
    'Sec-CH-UA': '"Not A Brand";v="99", "Chromium";v="137"',
    'Sec-CH-UA-Mobile': '?0', 'Sec-CH-UA-Platform': '"Windows"',
  };
  for (const [overrides, perDocument] of [
    [{}, true], [{ 'Sec-CH-UA-Platform': '"macOS"' }, true],
    [{ 'Sec-CH-UA-Platform': '"Android"' }, false], [{ 'Sec-CH-UA-Mobile': '?1' }, false],
    [{ 'Sec-CH-UA': '"Chromium";v="136"' }, false], [{ 'Sec-GPC': '1' }, false],
  ]) {
    const response = await get(origin + '/', 'JP', { headers: { ...desktop, ...overrides } });
    assert.equal(response.headers.get('document-isolation-policy'), perDocument ? 'isolate-and-require-corp' : null);
    assert.equal(response.headers.get('cross-origin-embedder-policy'), perDocument ? null : 'require-corp');
    assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin');
    await response.body?.cancel();
  }
  const head = await get(article, 'JP', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('cross-origin-embedder-policy'), 'unsafe-none');
  assert.equal(await head.text(), '');
}

function mockAd(status) {
  window.adsbygoogle = { push(args) {
    const slot = document.querySelector('ins.adsbygoogle');
    window.calls = [...(window.calls || []), args];
    if (status === 'filled') {
      const sample = document.createElement('span');
      sample.style.cssText = 'display:grid;place-items:center;width:320px;height:50px;background:#33353a;color:#e1e4eb;font:13px system-ui;letter-spacing:.04em';
      sample.textContent = '320 × 50  ·  Preview only';
      slot.append(sample);
    }
    slot.dataset.adStatus = status;
  } };
}

async function checkDisplay(browser, edge) {
  if (shots) mkdirSync(shots, { recursive: true });
  const context = await browser.newContext({ viewport: { width: 1200, height: 820 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  let scenario;
  let releaseDownload;
  const delayedDownload = new Promise(resolve => { releaseDownload = resolve; });
  const errors = [];
  const requests = [];
  // Replay the public beacon only on the first visit. Check that revealing
  // the unit cannot turn a referral into a second page view.
  const referral = 'https://referrer.invalid/';
  let replay = process.env.NC_TEST_BEACON_FILE && readFileSync(process.env.NC_TEST_BEACON_FILE);
  const reports = [];
  const stub = { 'access-control-allow-origin': '*' };
  page.on('pageerror', err => errors.push(err.message));
  await context.route('**/*', async route => {
    const url = route.request().url();
    if (url === referral + 'photos') {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><a href="' + origin + '/guide.html">Read the guide</a>'
      });
    }
    if (url === 'https://frame.invalid/') {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><p>simulated creative</p>' });
    }
    if (url === adUrl) {
      requests.push(url);
      if (scenario === 'delayed') {
        await delayedDownload;
        return route.abort();
      }
      if (scenario === 'blocked') return route.abort();
      const body = '(' + mockAd.toString() + ')(' + JSON.stringify(scenario) + ')';
      return route.fulfill({ contentType: 'text/javascript', headers: stub, body });
    }
    if (url === beacon) return route.fulfill({ contentType: 'text/javascript', headers: stub, body: replay || '' });
    const target = new URL(url);
    if (route.request().method() === 'POST' && target.pathname === '/cdn-cgi/rum'
        && [origin, 'https://cloudflareinsights.com'].includes(target.origin)) {
      const body = route.request().postData();
      if (body) reports.push(body);
      return route.fulfill({ status: 204, headers: stub });
    }
    if (target.protocol === 'blob:' && target.origin === origin) return route.continue();
    if (url === 'https://api.github.com/repos/lexluthor0304/NegativeConverter') {
      return route.fulfill({ json: { stargazers_count: 0 }, headers: stub });
    }
    if (!url.startsWith(origin + '/') || route.request().method() !== 'GET') {
      errors.push(url);
      return route.abort();
    }
    const hints = Object.fromEntries(Object.entries(route.request().headers())
      .filter(([name]) => name.startsWith('sec-ch-ua')));
    const res = await edge.dispatchFetch(url, { cf: { country: 'JP' }, headers: hints });
    const headers = Object.fromEntries(res.headers);
    delete headers['content-length'];
    delete headers['content-encoding'];
    return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
  });
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))));
  const scroll = async (bottom = true) => {
    await page.evaluate(end => window.scrollTo({ top: end ? document.body.scrollHeight : 0, behavior: 'instant' }), bottom);
    await settle();
  };
  const content = () => page.evaluate(() => ['main', 'body > footer'].map(selector => {
    const node = document.querySelector(selector);
    return [node.offsetTop, node.offsetWidth, node.offsetHeight];
  }));
  const begin = async (kind, width = 1200, path = '/guide.html') => {
    scenario = kind;
    requests.length = 0;
    await page.setViewportSize({ width, height: width < 600 ? 760 : 820 });
    if (replay) {
      await page.goto(referral + 'photos');
      await Promise.all([page.waitForURL(origin + path), page.getByText('Read the guide').click()]);
    } else {
      await page.goto(origin + path);
    }
    await page.evaluate(() => document.fonts.ready);
    await settle();
    assert.equal(requests.length, 0, 'no ad on initial visit');
    assert.equal(await page.locator('ins.adsbygoogle').count(), 0);
  };
  const area = page.locator('aside[aria-label="Advertisements"]');
  try {
    // The guide templates have different footer markup and mobile spacing.
    // Check the rendered position and link clearance on every eligible page.
    const samples = new Map([['/guide.html', 1200], ['/film-orange-mask.html', 390], ['/ai-film-photo-repair.html', 352]]);
    for (const path of new Set([...samples.keys(), ...guidePaths])) {
      const width = samples.get(path) ?? 360;
      await begin('filled', width, path);
      const before = await content();
      await scroll();
      await area.waitFor();
      await scroll();
      assert.deepEqual(await content(), before, path);
      const spec = await page.evaluate(() => {
        const slot = document.querySelector('ins.adsbygoogle');
        const box = slot.getBoundingClientRect();
        const parent = slot.parentElement.getBoundingClientRect();
        const tag = document.querySelector('script[src*="googlesyndication"]');
        const last = Math.max(...Array.from(document.querySelectorAll('footer a'), link => link.getBoundingClientRect().bottom));
        return {
          width: box.width, height: box.height, fits: box.left >= 0 && box.right <= document.documentElement.clientWidth,
          fixed: parent.width === 320 && parent.height === 50,
          wellSeparated: box.top - last >= 48, inFlow: getComputedStyle(slot.closest('aside')).position === 'static',
          client: slot.dataset.adClient, slot: slot.dataset.adSlot, mode: tag.dataset.privacyTreatments,
          async: tag.async, crossOrigin: tag.crossOrigin, calls: window.calls,
        };
      });
      assert.deepEqual(spec, {
        width: 320, height: 50, fits: true, fixed: true, wellSeparated: true, inFlow: true,
        client: 'ca-pub-1069480025527043', slot: '6608793497', mode: 'disablePersonalization',
        async: true, crossOrigin: 'anonymous', calls: [{}],
      }, path);
      if (shots && samples.has(path)) await page.screenshot({ path: shots + '/guide-' + width + '.png' });
      await scroll(false);
      await scroll();
      assert.deepEqual(requests, [adUrl]);
      assert.deepEqual(await page.evaluate(() => window.calls), [{}]);
      if (replay) {
        const source = await page.evaluate(() => document.referrer);
        // Some browsers omit the source on cross-site navigations. A page
        // view must retain exactly what the browser chose to disclose.
        assert.ok(['', referral].includes(source));
        await page.goto('about:blank');
        replay = null;
        const views = reports.map(body => JSON.parse(body)).filter(event => event.eventType === 1);
        assert.deepEqual(views.map(view => [view.location, view.referrer || '']), [[origin + path, source]]);
        assert.equal(views[0].siteToken, 'c54ec4c198244ad08a841fec699691b4');
        console.log('Guide with a simulated ad: one intercepted page view, referrer', source || '(withheld)');
      }
    }
    for (const kind of ['unfilled', 'blocked']) {
      await begin(kind);
      const before = await content();
      const done = page.waitForEvent(kind === 'blocked' ? 'requestfailed' : 'requestfinished', req => req.url() === adUrl);
      await scroll();
      await done;
      if (kind === 'unfilled') await page.waitForFunction(() => window.calls?.length === 1);
      await settle();
      assert.equal(await area.count(), 0);
      assert.deepEqual(await content(), before);
      assert.deepEqual(requests, [adUrl]);
      if (shots) await page.screenshot({ path: shots + '/guide-' + kind + '.png' });
    }
    for (const width of [320, 351]) {
      await begin('narrow', width);
      await scroll();
      assert.equal(requests.length, 0);
      assert.equal(await area.count(), 0);
    }

    // The footer must remain usable even if the external host never responds.
    const setting = page.locator('.guide-choice input:visible');
    await begin('delayed');
    try {
      const pending = page.waitForRequest(adUrl);
      await scroll();
      await pending;
      assert.equal(await area.count(), 0);
      await page.locator('footer a[href="/privacy.html"]').click();
      // The privacy page immediately normalizes ?lang via replaceState.
      // Wait for its usable control, not the transient pre-script URL.
      await setting.waitFor();
      const lang = await page.locator('html').getAttribute('lang');
      assert.equal(page.url(), origin + '/privacy.html?lang=' + lang);
      await setting.check();
    } finally {
      releaseDownload();
    }
    for (const lang of ['en', 'ja', 'zh']) {
      await page.click('.languages [data-lang="' + lang + '"]');
      assert.equal(await setting.isChecked(), true, lang);
    }
    if (shots) {
      await page.locator('#guide-ads-zh').scrollIntoViewIfNeeded();
      await page.locator('#guide-ads-zh').screenshot({ path: shots + '/guide-privacy.png' });
    }
    await begin('hidden');
    await scroll();
    assert.equal(requests.length, 0);
    await page.goto(origin + '/privacy.html?lang=en');
    assert.equal(await setting.isChecked(), true);
    await setting.uncheck();
    await begin('filled');
    await scroll();
    await area.waitFor();
    assert.deepEqual(requests, [adUrl]);
    // These browser signals may be present even without matching HTTP
    // headers. Exercise them against a page the edge deemed eligible.
    await page.addInitScript(() => {
      switch (location.hash) {
        case '#gpc': Object.defineProperty(navigator, 'globalPrivacyControl', { value: true }); break;
        case '#dnt': Object.defineProperty(navigator, 'doNotTrack', { value: '1' }); break;
        case '#data': Object.defineProperty(navigator, 'connection', { value: { saveData: true } }); break;
        case '#native': window.__TAURI__ = {}; break;
        case '#storage': Object.defineProperty(window, 'localStorage', { get: () => { throw new Error('denied'); } }); break;
        case '#offline': Object.defineProperty(navigator, 'onLine', { value: false }); break;
      }
    });
    for (const signal of ['gpc', 'dnt', 'data', 'native', 'storage', 'offline']) {
      // Use different documents to avoid same-page fragment navigation.
      await begin('suppressed', 1200, '/guide.html?test=' + signal + '#' + signal);
      await scroll();
      assert.deepEqual(requests, [], signal);
      assert.equal(await area.count(), 0);
    }
    // Actual Studio import on a narrow window must not contact the ad
    // service. Widen it after conversion and exercise the in-flow unit.
    await begin('filled', 1024, '/');
    assert.ok(await page.evaluate(() => crossOriginIsolated));
    await page.setInputFiles('#fileInput', {
      name: 'sample.png', mimeType: 'image/png',
      buffer: readFileSync('../negative2positive/test-fixtures/negative-gradient-16.png'),
    });
    await page.waitForSelector('body.studio-ready:not([data-studio-busy])', { timeout: 90000 });
    await settle();
    assert.deepEqual(requests, []);
    await page.evaluate(() => localStorage.setItem('nc_hide_guide_ads_v1', '1'));
    const resize = async width => {
      await page.setViewportSize({ width, height: 820 });
      await settle();
    };
    await resize(1440);
    assert.deepEqual(requests, []);
    const actions = page.locator('#studioHeader .studio-actions');
    const before = await actions.boundingBox();
    await page.evaluate(() => {
      localStorage.removeItem('nc_hide_guide_ads_v1');
      dispatchEvent(new Event('storage'));
    });
    const unit = page.locator('#studioHeader ins.adsbygoogle[data-ad-status="filled"]');
    await unit.waitFor();
    const rect = await unit.boundingBox();
    const after = await actions.boundingBox();
    const tools = await page.locator('#studioHeader .studio-bar-tools').boundingBox();
    // Firefox reports fractional device coordinates even for integer CSS widths.
    assert.ok(Math.abs(rect.width - 320) < 0.01 && Math.abs(rect.height - 50) < 0.01);
    assert.ok(Math.abs(after.x - before.x) < 0.01);
    assert.ok(rect.x - tools.x - tools.width >= 56 && after.x - rect.x - rect.width >= 56);
    assert.equal(await page.locator('#studioHeader').evaluate(el => el.offsetHeight), 55);
    assert.ok(await page.evaluate(() => crossOriginIsolated));
    if (browser.browserType().name() === 'chromium' && parseInt(browser.version(), 10) >= 137) {
      // A third-party frame without COEP must load while a worker still
      // receives shared memory from the isolated Studio.
      assert.deepEqual(await page.evaluate(async () => {
        const frame = document.createElement('iframe');
        frame.style.cssText = 'border:0;width:320px;height:50px';
        frame.src = 'https://frame.invalid/';
        document.querySelector('.studio-header-ad').replaceChildren(frame);
        const url = URL.createObjectURL(new Blob([
          'onmessage = e => postMessage([crossOriginIsolated, e.data.byteLength])'
        ], { type: 'text/javascript' }));
        const worker = new Worker(url);
        try {
          return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Isolation worker timed out')), 10000);
            worker.onmessage = e => { clearTimeout(timer); resolve(e.data); };
            worker.onerror = () => reject(new Error('Isolation worker failed'));
            worker.onmessageerror = () => reject(new Error('Shared memory transfer failed'));
            worker.postMessage(new SharedArrayBuffer(64));
          });
        } finally {
          worker.terminate();
          URL.revokeObjectURL(url);
        }
      }), [true, 64]);
      await page.frameLocator('.studio-header-ad iframe').getByText('simulated creative').waitFor();
    }
    if (shots) await page.locator('#studioHeader').screenshot({ path: shots + '/studio-header.png' });
    await resize(960);
    assert.equal(await area.count(), 0);
    await resize(1440);
    assert.deepEqual(requests, [adUrl]);
    assert.equal(await page.evaluate(() => window.calls.length), 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

export async function checkGuideAds(browser, pages) {
  const edge = createEdge();
  try {
    await checkRoutes(edge, pages);
    await checkDisplay(browser, edge);
    console.log('Web ads: Studio toolbar, 10 guides, reader privacy, no live ads, filled/empty/blocked and article geometry passed');
  } finally {
    await edge.dispose();
  }
}
