import assert from 'node:assert/strict';
import vercel from '../feedback.mjs';
import worker from '../../../cloudflare/worker.js';
import { MAX_REQUEST_BYTES } from './feedback-core.mjs';

const url = 'https://negative-converter.tokugai.com/api/feedback/';
const env = { FEEDBACK_GITHUB_TOKEN: 'mock' };
const post = (body, headers = {}) => worker.fetch(new Request(url, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body,
}), env);
const calls = [];
const original = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  calls.push([url, options.method, JSON.parse(options.body)]);
  return Response.json({ content: { sha: 'mock' } }, { status: 201 });
};
try {
  // A missing binding must not forward a user's message or attachments
  // to a legacy origin. Both spellings are used by installed clients.
  const github = globalThis.fetch;
  const forwarded = [];
  globalThis.fetch = async req => {
    forwarded.push(req.url);
    return new Response(null, { status: 204 });
  };
  const body = { message: 'Test film', images: [{ type: 'image/png', data: 'iVBORw0KGgo=' }] };
  for (const host of ['negative-converter.tokugai.com', 'example.org']) {
    for (const path of ['/api/feedback', '/api/feedback/']) {
      const request = new Request('https://' + host + path, {
        method: 'POST', body: JSON.stringify(body),
        headers: { Origin: 'tauri://localhost', 'Content-Type': 'application/json' }
      });
      const unavailable = await worker.fetch(request, {});
      assert.equal(unavailable.status, 503);
      assert.deepEqual(await unavailable.json(), { error: 'not_configured' });
      assert.equal(unavailable.headers.get('cache-control'), 'no-store');
      assert.equal(unavailable.headers.get('access-control-allow-origin'), 'tauri://localhost');
      assert.equal(request.bodyUsed, false);
    }
  }
  assert.deepEqual(forwarded, []);
  globalThis.fetch = github;
  const preflight = await worker.fetch(new Request(url, {
    method: 'OPTIONS', headers: { Origin: 'http://localhost:4173' },
  }), env);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('x'.repeat(MAX_REQUEST_BYTES + 1))).status, 413);
  assert.equal((await post('{"website":"spam"}')).status, 201);
  assert.equal(calls.length, 0);
  const response = await post(JSON.stringify(body));
  assert.equal(response.status, 201);
  assert.deepEqual(calls.map(call => call[1]), ['PUT', 'POST']);
  assert.equal(calls[0][2].branch, 'feedback-assets');
  assert.match(calls[1][2].body, /Test film/);
  assert.equal((await post('{}')).status, 400);
  assert.equal((await post('{}', { 'X-Real-IP': 'spoof' })).status, 429);

  process.env.FEEDBACK_GITHUB_TOKEN = 'mock';
  let status;
  await vercel({ method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '192.0.2.1' }, body }, {
    setHeader() {},
    status(code) { status = code; },
    json(data) { assert.deepEqual(data, { ok: true }); },
  });
  assert.equal(status, 201);
  assert.deepEqual(calls.map(call => call[1]), ['PUT', 'POST', 'PUT', 'POST']);
} finally {
  globalThis.fetch = original;
}
