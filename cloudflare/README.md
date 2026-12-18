# Negative Converter on Cloudflare

The production origin stays **https://negative-converter.tokugai.com**. The app
continues to decode and develop scans in the browser. Only an explicit feedback
submission sends text and optional attachments to the feedback service.

## Reproduce the local build

Use Node 24.24 (tested), npm and Chrome. From the repository root:

```sh
npm ci
npm test
cd cloudflare
npm ci
npm run build
npm test
npx cf deploy --prebuilt --dry-run
```

The local smoke runs on 127.0.0.1:8794. Set CHROME_BIN for a non-standard
browser installation. For interactive testing use `npm run preview`.
Run the build script before each preview. It prepares an independent Vite
site in build/site before cf builds the Worker and assets. Calling cf build
alone can reuse stale files. The regular web and Tauri builds do not use
this package. Vercel Analytics is omitted in this build.

## Referral reporting

The Cloudflare build adds the public [Web Analytics snippet](https://developers.cloudflare.com/web-analytics/get-started/)
from `analytics.html` to each page. It runs only on the production origin. The
[zone can also inject the beacon](https://developers.cloudflare.com/web-analytics/faq/).
The module checks the parsed document first so the page loads one beacon.
If activating zone injection, verify its token matches the manual site token.
Local previews, desktop builds and CLI conversions do not load this module.

The local smoke intercepts every request in a simulated production context.
With `NC_TEST_BEACON_FILE=/path/to/beacon.min.js npm test` the smoke replays a
local copy of the public beacon and checks the site token and referring origin
in intercepted reports. No test views go to Cloudflare. The default smoke uses
a stand-in so it can run offline. Real referral reporting still depends on
browsers forwarding a referrer and allowing the beacon.

To repeat the smoke
against the deployed assets from the same build use
`NC_VERIFY_ORIGIN=https://negative-converter.tokugai.com npm test` in this directory.

## Hosting and rollback

* Serve the HTML paths in the sitemap verbatim, including .html. The Worker
  maps /, /ja/ and /zh/ to their index files. Existing index.html redirects
  keep query strings. Static headers come from the root vercel.json, including
  isolation for SharedArrayBuffer and the camera permission.
* [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
  cap a single asset at 25 MiB. Split the large MI-GAN model and ORT WebGPU runtime on disk
  and stream the two halves at the original fingerprinted URL. Smoke tests
  check the hashes of both models and the WebAssembly runtimes against the source files. No R2 bucket is required.
* Both feedback paths accept OPTIONS and POST without a redirect. Set
  FEEDBACK_GITHUB_TOKEN as a Worker secret to enable direct submission
  to the intended repository. Until the secret is configured, only production POST requests
  pass through to the existing Vercel origin. Other hosts return 503.
  The Vercel credential failed a repository check on 2026-12-18. Do not
  copy it to this Worker or assume issue creation is operational. See ../negative2positive/api/feedback.mjs
  for scopes. Keep local-origin access disabled in production. Throttling
  remains per isolate and is best effort. Tests mock all GitHub writes.
* The fetch trigger covers only negative-converter.tokugai.com/*.
  Running cf deploy from this directory targets production.
  Before a production rollout, verify the deployed version on a separate host,
  including Wasm MIME, both hashes, a real conversion and CORS. Check the
  configured feedback path with a non-writing invalid submission. A successful
  GitHub issue and attachment require a separately approved test.
* At migration, retain the existing Vercel domain and save its DNS-only
  CNAME value and TTL. Proxy the existing CNAME
  and attach a [Worker route](https://developers.cloudflare.com/workers/configuration/routing/routes/)
  for negative-converter.tokugai.com/* only. Verify TLS, canonical and download
  URLs, desktop preflights and the model checks on the unchanged origin.
  To roll back, remove that route and restore the original DNS-only record (TTL 600).
  Keep other tokugai.com records unchanged.

## Library decisions

The CLI and Vite plugin live here to avoid loading Cloudflare tooling into
the desktop app. The feedback service returns standard Responses and is
shared with the Vercel adapter. The conversion engine has no Worker binding.

Run `node scripts/compare-ort.mjs` from the repo root after installing the
isolated trial as described in its header. With Chrome 159 on one WASM
thread, 1.19.2 and 1.31.1 returned identical MI-GAN samples and semantic
logits on the two deterministic probes. This does not cover WebGPU,
WebKit, memory pressure or real rolls. The candidate JSEP binary is
29,520,971 bytes and its WASM loader uses different URL options. Keep the
pin until those paths and binary delivery are tested.

Next, separate import, session state and export orchestration in main.js
behind the existing browser smoke tests. Compare a TIFF decoder candidate
on planar and interleaved 16-bit scans, both byte orders, tiled sources,
peak memory and pixel digests. Verify HEIF updates against the actual
vendored JS and WASM pair. Test OpenCV changes against crop and dust
fixtures on SIMD and scalar paths. Preserve LibRaw native/WASM parity.
