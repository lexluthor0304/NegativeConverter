import { handleFeedback } from '../negative2positive/api/_lib/feedback-service.mjs';
import { MAX_REQUEST_BYTES } from '../negative2positive/api/_lib/feedback-core.mjs';

async function readJson(request) {
  if (!request.body) return null;
  let size = 0;
  const decoder = new TextDecoder();
  let text = '';
  for await (const bytes of request.body) {
    size += bytes.byteLength;
    if (size > MAX_REQUEST_BYTES) {
      throw Object.assign(new Error('Request too large'), { code: 'PAYLOAD_TOO_LARGE' });
    }
    text += decoder.decode(bytes, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

async function feedback(request, env) {
  // Only on the production zone route: keep the existing Vercel origin
  // until a replacement repository-scoped Worker secret has been provisioned.
  const url = new URL(request.url);
  if (request.method === 'POST' && !env.FEEDBACK_GITHUB_TOKEN && url.hostname === 'negative-converter.tokugai.com') {
    url.pathname = '/api/feedback/';
    return fetch(new Request(url, request), { redirect: 'manual' });
  }
  const headers = Object.fromEntries(request.headers);
  // Only Cloudflare's address should determine the best-effort throttle.
  headers['x-real-ip'] = headers['cf-connecting-ip'] || 'unknown';
  return handleFeedback({ method: request.method, headers }, env,
    () => readJson(request), env.FEEDBACK_ALLOW_LOCAL_ORIGINS === '1');
}

async function model(request, env, url) {
  const parts = await Promise.all([0, 1].map(i =>
    env.ASSETS.fetch(new URL(url.pathname + '.' + i, url).href)));
  if (parts.some(p => p.status !== 200)) return new Response(null, { status: 404 });
  const length = parts.reduce((sum, p) => sum + Number(p.headers.get('content-length')), 0);
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  if (request.method === 'HEAD') {
    if (length) headers['Content-Length'] = String(length);
    return new Response(null, { headers });
  }
  const stream = length ? new FixedLengthStream(length) : new IdentityTransformStream();
  parts[0].body.pipeTo(stream.writable, { preventClose: true })
    .then(() => parts[1].body.pipeTo(stream.writable))
    .catch(() => stream.writable.abort().catch(() => {}));
  return new Response(stream.readable, { headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (['/index.html', '/ja/index.html', '/zh/index.html'].includes(path)) {
      url.pathname = path.slice(0, -'index.html'.length);
      return Response.redirect(url, 308);
    }
    if (/^\/api\/feedback\/?$/.test(path)) return feedback(request, env);
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    if (/^\/assets\/migan_pipeline_v2-[\w-]+\.onnx$/.test(path)) return model(request, env, url);
    if (path === '/zh' || path === '/ja') {
      url.pathname += '/';
      return Response.redirect(url, 308);
    }
    if (['/', '/zh/', '/ja/'].includes(path)) {
      url.pathname += 'index.html';
      return env.ASSETS.fetch(new Request(url, request));
    }
    return new Response('Not found', { status: 404 });
  },
};
