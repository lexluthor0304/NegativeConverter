import assert from 'node:assert/strict';
import test from 'node:test';
import { avoidWasmThreadPool, canDecodeRaw, detectBrowserEngine } from './browserEngine.js';

const agent = userAgent => ({ navigator: { userAgent } });
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/';

test('the engine is read from the brands, then from the user agent', () => {
  assert.equal(detectBrowserEngine({}), 'none');
  assert.equal(detectBrowserEngine({ navigator: { userAgentData: { brands: [{ brand: 'Microsoft Edge' }] } } }), 'chromium');
  assert.equal(detectBrowserEngine(agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/140 Mobile Safari/604.1')), 'webkit');
  assert.equal(detectBrowserEngine(agent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36')), 'chromium');
  assert.equal(detectBrowserEngine(agent('Mozilla/5.0 (Windows NT 10.0; rv:145.0) Gecko/20100101 Firefox/145.0')), 'none');
});

test('only the WebKit whose thread pools end the page goes without them', () => {
  assert.equal(avoidWasmThreadPool(agent(`${SAFARI}27.2 Safari/605.1.15`)), true);
  assert.equal(avoidWasmThreadPool(agent(`${SAFARI}27.21 Safari/605.1.15`)), false);
  assert.equal(avoidWasmThreadPool(agent(`${SAFARI}27.3 Safari/605.1.15`)), false);
});

test('a browser reads RAW files when it has WebAssembly and asks for the kind of worker', () => {
  const ended = [];
  class Modern { constructor(url, options) { this.type = options.type; } terminate() { ended.push(this.type); } }
  class Old { terminate() {} }
  class Guarded { constructor(url, options) { void options.type; throw new Error('Refused to create a worker'); } }
  assert.equal(canDecodeRaw({ Worker: Modern, WebAssembly: {} }), true);
  assert.deepEqual(ended, ['module'], 'and leaves none running');
  assert.equal(canDecodeRaw({ Worker: Old, WebAssembly: {} }), false);
  assert.equal(canDecodeRaw({ Worker: Guarded, WebAssembly: {} }), true, 'a policy against this worker says nothing about the others');
  assert.equal(canDecodeRaw({ Worker: Modern }), false);
  assert.equal(canDecodeRaw({ WebAssembly: {} }), false);
});
