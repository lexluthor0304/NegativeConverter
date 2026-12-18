// Separate from the website beacon. Only a native client sends these events.
// The Worker never forwards or stores the request, user agent, URL or IP.
const MAX_BYTES = 128;
const EVENTS = new Set(['start', 'develop', 'export']);
const SYSTEMS = new Set(['macos', 'windows', 'linux']);
const RELEASE = /^(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,3})$/;

function reply(status) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

export async function desktopUsage(request, env) {
  if (request.method !== 'POST') return reply(405);
  const h = request.headers;
  if (new URL(request.url).search || h.has('Origin') || h.has('Cookie') || h.has('Authorization')) return reply(400);
  if (h.get('Content-Type') !== 'application/json' || h.has('Content-Encoding')) return reply(415);
  if (!request.body || Number(h.get('Content-Length')) > MAX_BYTES) return reply(413);
  if (!env.DESKTOP_USAGE?.writeDataPoint || !env.DESKTOP_USAGE_LIMIT?.limit) return reply(503);

  try {
    // Only the rate limiter uses the Cloudflare-provided address. The key
    // expires with the limiter window. Never use an app or installation ID.
    const { success } = await env.DESKTOP_USAGE_LIMIT.limit({
      key: h.get('CF-Connecting-IP') || 'unknown',
    });
    if (!success) return reply(429);
  } catch {
    return reply(503);
  }

  let point;
  try {
    let bytes = 0;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    for await (const chunk of request.body) {
      bytes += chunk.byteLength;
      if (bytes > MAX_BYTES) return reply(413);
      text += decoder.decode(chunk, { stream: true });
    }
    const body = text + decoder.decode();
    const data = JSON.parse(body);
    // Native serde emits compact JSON. Requiring that exact representation
    // rejects duplicate keys, escaped fields and trailing data as well.
    if (JSON.stringify(data) !== body || Object.keys(data).length !== 5) return reply(400);
    const { v, event, os, channel, version } = data;
    if (v !== 1 || !EVENTS.has(event) || !SYSTEMS.has(os)
        || !(channel === 'standalone' || (channel === 'mac-store' && os === 'macos'))
        || typeof version !== 'string' || !RELEASE.test(version)) return reply(400);
    point = { indexes: [event], blobs: [os, channel, version] };
  } catch {
    return reply(400);
  }
  try {
    env.DESKTOP_USAGE.writeDataPoint(point);
    return reply(204);
  } catch {
    return reply(503);
  }
}
