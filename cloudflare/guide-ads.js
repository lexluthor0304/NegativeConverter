// Keep this list explicit. A new Studio route must never inherit an ad slot
// or lose isolation just because it ends in .html.
export const guidePaths = [
  '/guide.html',
  '/slide-film-correction.html',
  '/ai-film-photo-repair.html',
  '/film-type-detection.html',
  '/raw-negative-converter.html',
  '/iphone-proraw-negative-converter.html',
  '/negative-lab-pro-alternative.html',
  '/batch-film-negative-converter.html',
  '/film-orange-mask.html',
  '/35mm-film-border-sprocket-holes.html',
];

// Without a certified consent flow, don't request ads at all in the EEA,
// UK or Switzerland. Unknown locations, Tor and privacy signals fail closed.
// Use Cloudflare's request metadata only, never an IP or client-supplied geo.
const excluded = new Set((
  'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE ' +
  'IS LI NO GB UK CH AX GF GP MQ RE YT MF EU XX ZZ'
).split(' '));

export function eligiblePage(request) {
  const { origin, pathname } = new URL(request.url);
  const country = request.cf?.country;
  return origin === 'https://negative-converter.tokugai.com' && (guidePaths.includes(pathname) || pathname === '/')
    && typeof country === 'string' && /^[A-Z]{2}$/.test(country) && !excluded.has(country)
    && request.headers.get('Sec-GPC') !== '1' && request.headers.get('DNT') !== '1'
    && request.headers.get('Save-Data')?.toLowerCase() !== 'on'
    && !['frame', 'iframe'].includes(request.headers.get('Sec-Fetch-Dest'));
}

// Chromium 137+ on desktop supports per-document isolation. COEP would
// also require every embedded frame to opt in, including AdSense frames.
// Unknown clients, mobile and browsers without hints retain COEP.
function desktopDocumentIsolation(headers) {
  const version = headers.get('Sec-CH-UA')?.match(/"Chromium";\s*v="(\d+)"/);
  return Number(version?.[1]) >= 137 && headers.get('Sec-CH-UA-Mobile') === '?0'
    && ['"Windows"', '"macOS"', '"Linux"', '"Chrome OS"'].includes(headers.get('Sec-CH-UA-Platform'));
}

export async function servePage(request, env) {
  const url = new URL(request.url);
  const studio = url.pathname === '/';
  if (studio) url.pathname += 'index.html';
  if (!eligiblePage(request)) return env.ASSETS.fetch(studio ? new Request(url, request) : request);

  // Fetch the full document. A cached partial or conditional response from
  // the static variant cannot be used to produce a visitor-specific page.
  const source = await env.ASSETS.fetch(url.href);
  if (source.status !== 200 || !source.headers.get('Content-Type')?.startsWith('text/html')) return source;
  const response = new Response(request.method === 'HEAD' ? null : source.body, source);
  if (request.method === 'HEAD') await source.body?.cancel();
  const { headers } = response;
  for (const key of ['ETag', 'Last-Modified', 'Content-Length', 'Accept-Ranges']) headers.delete(key);
  headers.set('Cache-Control', 'private, no-store');
  if (studio) {
    // Only the top-level editor changes. Keep COOP, camera policy and
    // the existing COEP headers on scripts, workers and model assets.
    if (desktopDocumentIsolation(request.headers)) {
      headers.delete('Cross-Origin-Embedder-Policy');
      headers.set('Document-Isolation-Policy', 'isolate-and-require-corp');
      headers.append('Vary', 'Sec-CH-UA, Sec-CH-UA-Mobile, Sec-CH-UA-Platform');
    }
    if (request.method === 'HEAD') return response;
    return new HTMLRewriter().on('body', {
      element(body) {
        body.append('<script type="module" src="/studio-display.js"></script>', { html: true });
      },
    }).transform(response);
  }
  // AdSense embeds cross-origin frames. Only these read-only articles have
  // this exception. Keep COOP and disable camera access on the same page.
  headers.set('Cross-Origin-Embedder-Policy', 'unsafe-none');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (request.method === 'HEAD') return response;
  return new HTMLRewriter().on('body > footer', {
    element(footer) {
      footer.after('<script type="module" src="/guide-display.js"></script>', { html: true });
    },
  }).transform(response);
}
