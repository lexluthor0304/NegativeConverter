import assert from 'node:assert/strict';
import vercel from '../feedback.mjs';
import worker from '../../../cloudflare/worker.js';
import { MAX_REQUEST_BYTES } from './feedback-core.mjs';

const url = 'https://example.org/api/feedback/';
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
  const proxy = globalThis.fetch;
  globalThis.fetch = async req => {
    assert.equal(req.url, 'https://negative-converter.tokugai.com/api/feedback/');
    return new Response(null, { status: 204 });
  };
  assert.equal((await worker.fetch(new Request('https://negative-converter.tokugai.com/api/feedback',
    { method: 'POST' }), {})).status, 204);
  assert.equal((await worker.fetch(new Request(url, { method: 'POST' }), {})).status, 503);
  globalThis.fetch = proxy;
  const preflight = await worker.fetch(new Request(url, {
    method: 'OPTIONS', headers: { Origin: 'http://localhost:4173' },
  }), env);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('x'.repeat(MAX_REQUEST_BYTES + 1))).status, 413);
  assert.equal((await post('{"website":"spam"}')).status, 201);
  assert.equal(calls.length, 0);
  const body = { message: 'Test film', images: [{ type: 'image/png', data: 'iVBORw0KGgo=' }] };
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
