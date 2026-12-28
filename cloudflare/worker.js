import { homePaths } from '../negative2positive/content/home-languages.mjs';
import { splitAssetType } from './large-assets.js';
import { desktopUsage } from './desktop-usage.js';
import { guidePaths, servePage } from './guide-ads.js';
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

function feedback(request, env) {
  // The Worker owns both feedback paths. handleFeedback checks the
  // binding before reading attachments and returns 503 if unconfigured.
  const headers = Object.fromEntries(request.headers);
  // Only Cloudflare's address should determine the best-effort throttle.
  headers['x-real-ip'] = headers['cf-connecting-ip'] || 'unknown';
  return handleFeedback({ method: request.method, headers }, env,
    () => readJson(request), env.FEEDBACK_ALLOW_LOCAL_ORIGINS === '1');
}

async function streamAsset(request, env, url, type) {
  // The assets binding can omit Content-Length on HEAD. Read only GET
  // headers, then cancel the unconsumed bodies on HEAD and cache hits.
  const parts = await Promise.all([0, 1].map(i =>
    env.ASSETS.fetch(new URL(url.pathname + '.' + i, url).href)));
  const cancel = () => parts.forEach(p => p.body?.cancel().catch(() => {}));
  if (parts.some(p => p.status !== 200)) {
    cancel();
    return new Response(null, { status: 404 });
  }
  const sizes = parts.map(p => Number(p.headers.get('content-length')));
  const length = sizes.every(n => Number.isSafeInteger(n) && n > 0) ? sizes[0] + sizes[1] : 0;
  const headers = {
    'Content-Type': type,
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    ETag: '"' + url.pathname.slice('/assets/'.length) + '"',
  };
  const tags = request.headers.get('if-none-match')?.split(',').map(s => s.trim().replace(/^W\//, ''));
  if (tags?.includes('*') || tags?.includes(headers.ETag)) {
    cancel();
    return new Response(null, { status: 304, headers });
  }
  if (request.method === 'HEAD') {
    cancel();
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
    if (path === '/api/desktop-usage') return desktopUsage(request, env);
    if (homePaths.some(home => path === home + 'index.html')) {
      url.pathname = path.slice(0, -'index.html'.length);
      return Response.redirect(url, 308);
    }
    if (/^\/api\/feedback\/?$/.test(path)) return feedback(request, env);
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    if (guidePaths.includes(path) || path === '/') return servePage(request, env);
    const type = splitAssetType(path);
    if (type) return streamAsset(request, env, url, type);
    if (homePaths.includes(path + '/')) {
      url.pathname += '/';
      return Response.redirect(url, 308);
    }
    if (homePaths.includes(path)) {
      url.pathname += 'index.html';
      return env.ASSETS.fetch(new Request(url, request));
    }
    return new Response('Not found', { status: 404 });
  },
};
