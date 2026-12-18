// Install the previous release independently, e.g.
// npm install --prefix build/ort-trial --ignore-scripts onnxruntime-web@1.19.2
// node scripts/compare-ort.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const pkg = resolve('build/ort-trial/node_modules/onnxruntime-web');
const version = JSON.parse(readFileSync(pkg + '/package.json')).version;
const server = await createServer({
  configFile: 'negative2positive/vite.config.js',
  server: { host: '127.0.0.1', port: 5198, strictPort: true },
});
let browser;
try {
  await server.listen();
  browser = await chromium.launch(process.env.CHROME_BIN
    ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
  const page = await browser.newPage();
  await page.route('**/trial/*', route => {
    const file = new URL(route.request().url()).pathname.split('/').pop();
    if (!['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'].includes(file)) return route.abort();
    return route.fulfill({ path: pkg + '/dist/' + file,
      contentType: file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
  });
  await page.goto('http://127.0.0.1:5198/robots.txt');
  const result = await page.evaluate(async () => {
    const { runInferenceThreadProbe, compareInferenceProbes } = await import('/src/app/inferenceThreads.harness.mjs');
    const options = { threads: 1, runs: 3 };
    const current = await runInferenceThreadProbe(options);
    const previous = await runInferenceThreadProbe({ ...options, runtime: async () => {
      const ort = await import('/trial/ort.wasm.min.mjs');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = location.origin + '/trial/';
      return ort;
    } });
    const timings = p => ({ migan: p.migan.ms, semantic: p.semantic.ms });
    return { previous: timings(previous), current: timings(current), delta: compareInferenceProbes(previous, current) };
  });
  console.log({ chrome: browser.version(), previousVersion: version, ...result });
  assert.equal(result.delta.migan.differing, 0, 'MI-GAN sample mismatch');
  assert.equal(result.delta.semantic.differing, 0, 'EfficientViT logit mismatch');
  assert.equal(result.delta.semantic.labelCellsDiffering, 0, 'EfficientViT classification mismatch');
} finally {
  await browser?.close();
  await server.close();
}
