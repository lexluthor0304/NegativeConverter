import assert from 'node:assert/strict';
import worker from '../../../cloudflare/worker.js';

const url = 'https://negative-converter.tokugai.com/api/desktop-usage';
const points = [];
const limited = [];
const env = {
  DESKTOP_USAGE: { writeDataPoint: point => points.push(point) },
  DESKTOP_USAGE_LIMIT: { async limit({ key }) { limited.push(key); return { success: true }; } },
};
const input = { v: 1, event: 'start', os: 'macos', channel: 'standalone', version: '1.0.12' };
const response = async (payload, options = {}) => {
  const { headers, bindings = env, endpoint = url, method = 'POST' } = options;
  const res = await worker.fetch(new Request(endpoint, {
    method, headers: {
      'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.7',
      'X-Real-IP': '198.51.100.12', 'User-Agent': 'not an event field', ...headers,
    },
    body: method === 'POST' ? payload : undefined,
    duplex: 'half',
  }), bindings);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(await res.text(), '');
  return res.status;
};
const post = (data, options) => response(JSON.stringify(data), options);
for (const os of ['macos','windows','linux']) {
  for (const channel of os === 'macos' ? ['mac-store', 'standalone'] : ['standalone']) {
    for (const event of ['start','develop','export']) {
      assert.equal(await post({ ...input, os, channel, event }), 204);
      assert.deepEqual(points.at(-1), { indexes: [event], blobs: [os, channel, '1.0.12'] });
      assert.equal(limited.at(-1), '192.0.2.7');
    }
  }
}
assert.equal(points.length, 12);
for (const method of ['OPTIONS','GET','HEAD','PUT','DELETE']) {
  assert.equal(await post(input, { method }), 405);
}
for (const header of [{ Origin: 'null' }, { Origin: 'tauri://localhost' },
  { Origin: 'https://negative-converter.tokugai.com' }, { cookie: 'a=b' }, { authorization: 'client' }]) {
  assert.equal(await post(input, { headers: header }), 400);
}
assert.equal(await post(input, { endpoint: url + '?roll=1' }), 400);
assert.equal(await post(input, { headers: { 'content-type': 'text/plain' } }), 415);
assert.equal(await post(input, { headers: { 'content-encoding':'gzip' } }), 415);
assert.equal(await post(input, { headers: { 'content-length':'129' } }), 413);
assert.equal(await response('a'.repeat(129)), 413);
assert.equal(await response(new ReadableStream({
  start(controller) {
    controller.enqueue(new Uint8Array(64));
    controller.enqueue(new Uint8Array(65));
    controller.close();
  },
})), 413);
for (const data of [null, true, [], {}, 'string', 42, { ...input, event: 'photo' },
  { ...input, os: 'ios' }, { ...input, os: 'android' }, { ...input, os: 'macOS 26.1.1' },
  { ...input, v: 2 }, { ...input, v: '1' }, { ...input, channel: 'web' }, { ...input, os: 'linux', channel: 'mac-store' },
  { ...input, filename: 'a.dng' }, { ...input, userId: 7 }, { ...input, version: '1.0.1-foo' },
  { ...input, version: '1.0' }, { ...input, version: ['1.0.12'] }, { ...input, version: '0.1.2+test' },
  { ...input, version: '001.12.3' }, { ...input, version: '1.2.34567' }, { ...input, event: undefined }]) {
  assert.equal(await post(data), 400, JSON.stringify(data));
}
for (const broken of ['{','{"event":"abc",'+JSON.stringify(input).slice(1), JSON.stringify(input)+'\n',
  new Uint8Array([0xfe,0xff])]) assert.equal(await response(broken), 400);
assert.equal(await post(input, { bindings: {} }), 503);
assert.equal(await post(input, { bindings: { DESKTOP_USAGE: env.DESKTOP_USAGE } }), 503);
assert.equal(await post(input, { bindings: { ...env, DESKTOP_USAGE_LIMIT: { limit() { return { success: false }; } } } }), 429);
assert.equal(await post(input, { bindings: { ...env, DESKTOP_USAGE_LIMIT: { limit() { throw Error(); } } } }), 503);
assert.equal(await post(input, { bindings: { ...env, DESKTOP_USAGE: { writeDataPoint() { throw Error(); } } } }), 503);
assert.equal(points.length, 12, 'unexpected data written');
console.log('Desktop usage Worker accepts the twelve event/platform/channel combinations only, no browser payloads');
