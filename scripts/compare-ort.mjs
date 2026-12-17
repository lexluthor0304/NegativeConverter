// Install a candidate independently, e.g.
// npm install --prefix build/ort-trial --ignore-scripts onnxruntime-web@1.31.1
// node scripts/compare-ort.mjs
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
    if (!['ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.wasm'].includes(file)) return route.abort();
    return route.fulfill({ path: pkg + '/dist/' + file,
      contentType: file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
  });
  await page.goto('http://127.0.0.1:5198/robots.txt');
  const result = await page.evaluate(async () => {
    const { runInferenceThreadProbe, compareInferenceProbes } = await import('/src/app/inferenceThreads.harness.mjs');
    const options = { threads: 1, runs: 3 };
    const base = await runInferenceThreadProbe(options);
    const trial = await runInferenceThreadProbe({ ...options, runtime: async () => {
      const ort = await import('/trial/ort.wasm.bundle.min.mjs');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = { wasm: location.origin + '/trial/ort-wasm-simd-threaded.wasm' };
      return ort;
    } });
    const timings = p => ({ migan: p.migan.ms, semantic: p.semantic.ms });
    return { base: timings(base), trial: timings(trial), delta: compareInferenceProbes(base, trial) };
  });
  console.log({ chrome: browser.version(), version, ...result });
} finally {
  await browser?.close();
  await server.close();
}
