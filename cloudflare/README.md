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
Before changing automatic injection, verify the public token on the
site entry for `negative-converter.tokugai.com`. A read-only check with
`cf rum site-info list` on 2026-12-18 found the exact production host and
script from this build, with `auto_install` disabled. Only the matching
site's public token belongs in this HTML.
Local previews, desktop builds and CLI conversions do not load this module.

After deployment, select the production site and a time range in Web Analytics.
Use the [Referer dimension](https://developers.cloudflare.com/web-analytics/data-metrics/dimensions/)
to see external referring hosts. Compare a normal link from a separate
site with a direct visit. An empty value can also reflect the referring
site’s policy or browser privacy controls. Keep automatic injection off
while this build supplies the script.

The local smoke intercepts every request in a simulated production context.
With `NC_TEST_BEACON_FILE=/path/to/beacon.min.js npm test` the smoke replays a
local copy of the public beacon and checks the site token and referring origin
in intercepted reports. This covers all 16 HTML pages, a direct visit, an
explicit referral, an automatically injected script and separate Studio
sessions importing a 16-bit PNG and a synthetic CFA DNG. The DNG check
also verifies that the packaged LibRaw module loads through the Worker.
The guide test follows a link from another site, shows a simulated ad, scrolls
away and back, and checks that only one page view carries the browser's
original referrer. A real navigation can withhold the referrer.
The test checks the browser-provided value, one load per navigation, and
that readable Studio payloads contain neither the file name nor image URLs.
No test views go to Cloudflare. The default smoke uses
a stand-in so it can run offline. Real referral reporting still depends on
browsers forwarding a referrer and allowing the beacon.

To repeat the smoke
against the deployed assets from the same build use
`NC_VERIFY_ORIGIN=https://negative-converter.tokugai.com npm test` in this directory.

## Desktop usage

The desktop app can send three opt-in counters to `POST /api/desktop-usage`.
The native toggle defaults to off. The production build sends no installation
ID or photo metadata. Development and debug builds never send these events.
The Worker validates the packet and uses `DESKTOP_USAGE_LIMIT` for throttling.
Only the event, OS family, channel and version reach `DESKTOP_USAGE`, the
Analytics Engine binding for `nc_desktop_usage`. Keep these counts separate
from site visits. See [the setup and consent notes](../docs/desktop-usage.md)
and [the seven-day panel query](desktop-usage.sql). The dataset is created
on the first write. A dry run does not create the dashboard or publish data.

## Manual AdSense placements

The Worker checks the production host, country and privacy signals before
inserting a module. The [web editor](studio-display.js) on `/` waits for a
converted photo and enough space between the brand and the actions. It
keeps COOP same-origin. For eligible desktop Chromium 137+ requests, the
Worker uses [Document Isolation Policy](https://developer.chrome.com/blog/document-isolation-policy)
with isolate-and-require-corp so the editor retains shared memory and an
embedded ad can use its own policy. Other clients retain COEP require-corp,
which can block third-party frames.
The [guide module](guide-display.js) waits for the footer to approach the
viewport on ten reading pages. Both use the same [fixed unit](display-unit.js)
and browser preference. Only eligible guides use COEP unsafe-none.
From the repository root, `npm run dev:web` shows a local sample after import.
Packaged apps and static previews do not include the placement.
Review the [placement, privacy and Auto ads settings](../docs/guide-ads.md)
before publishing. Normal local previews do not contact Google.

The local smoke uses the built Worker and static headers with simulated
locations. A browser intercepts all network activity and returns a mock
creative, an unfilled response or a blocked request. Set
`NC_GUIDE_SCREENSHOTS` to a local directory to save layout evidence.

## Hosting and rollback

* Serve the HTML paths in the sitemap verbatim, including .html. The Worker
  maps /, /ja/ and /zh/ to their index files. Existing index.html redirects
  keep query strings. Static headers come from the root vercel.json, including
  isolation for SharedArrayBuffer and the camera permission. The Worker
  sets COEP to unsafe-none and disables camera access only for guide
  responses that carry the module. Those responses use private, no-store.
* [Workers limits](https://developers.cloudflare.com/workers/platform/limits/)
  cap a single asset at 25 MiB. Split the large MI-GAN model and ORT WebGPU runtime on disk
  and stream the two halves at the original fingerprinted URL. Smoke tests
  check the hashes of both models and the WebAssembly runtimes against the source files. No R2 bucket is required.
* Both feedback paths accept OPTIONS and POST without a redirect. Set
  FEEDBACK_GITHUB_TOKEN as a dedicated Worker secret to enable submission
  to the intended repository. With no binding, POST returns 503 before
  parsing the message or forwarding any attachment. This applies to the
  production host too. The CLI listed the binding on 2026-12-18. This
  confirms its presence only. See [feedback scopes](../negative2positive/api/feedback.mjs).
  Keep local-origin access disabled in production. Throttling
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

The app loads [ONNX Runtime Web](https://onnxruntime.ai/docs/tutorials/web/deploy.html)
1.31.1 on demand. Each worker registers one provider bundle. Before opting
into the GPU bundle, request an adapter with a timeout and pass it through
[env.webgpu.adapter](https://onnxruntime.ai/docs/api/js/interfaces/Env.WebGpuFlags.html).
A missing, stalled, denied or software adapter selects the 14,848,852-byte
CPU binary. The WebGPU bundle uses the 28,747,738-byte Asyncify binary,
served through the same split-file mechanism as MI-GAN. Prefer the CPU
path on WebKit. If GPU session creation fails, try WASM in that realm.
WebKit 27.2 uses one WASM thread for inference and single-threaded LibRaw
after observed content process exits during WASM compilation. Shared photo
buffers and the two-stage RAW preview remain available.
Keep the onnxruntime-web package, its JS modules and its binaries together.

Run `node scripts/compare-ort.mjs` from the repo root after installing the
isolated 1.19.2 trial described in its header. The single-threaded Chrome
probes returned the same 786,432 MI-GAN values and 614,400 semantic logits
on both versions. Separately, the local Worker smoke exercises inference,
release, MIME types and reassembled asset hashes. Use `NC_TEST_BROWSER=webkit`
or `NC_TEST_BROWSER=firefox` with matching Playwright browsers installed to
repeat that smoke. `NC_TEST_FIREFOX_BIN` can point at an isolated test launcher.

See the [imaging upgrade notes](../docs/imaging-pipeline-v2.md) for RAW,
LibTIFF, colour conversion, performance results and remaining limitations.
