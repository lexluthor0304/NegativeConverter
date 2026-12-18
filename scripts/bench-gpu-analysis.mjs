// Local adversarial comparison. No test pixels or results leave this browser.
// Includes uploads, chunking, mapping and restoring the CPU data structure.
// --expect-cpu explicitly tests an unavailable hardware adapter (e.g. a
// Firefox build with navigator.gpu but no Metal support). The normal mode
// always requires real GPU measurements.
import { launchStudioBrowser } from './studio-browser.mjs';
import { createServer } from 'vite';

const server = await createServer({
  root: 'negative2positive', configFile: false, logLevel: 'error',
  server: { host: '127.0.0.1', port: 5190, hmr: false },
  optimizeDeps: { noDiscovery: true }
});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await launchStudioBrowser();
  const page = await browser.newPage();
  page.on('console', entry => console.log(entry.text()));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Axis timing</title>' });
    return route.continue();
  });
  await page.goto(origin);
  await page.evaluate(async ({ repetitions, expectCpu }) => {
    const { createWebGpuAxis } = await import('/src/silvercore/analysis/webGpuAxis.js');
    const { analysisBoundsFor, accumulateAnalysisHistograms, createAnalysisHistograms, channelLevelsFromHistograms } =
      await import('/src/silvercore/engine/ImageProcessor.js');
    if (expectCpu) {
      const adapter = await navigator.gpu?.requestAdapter();
      if (adapter && !adapter.isFallbackAdapter && !adapter.info?.isFallbackAdapter) {
        throw new Error('This browser can supply a hardware adapter. Run the GPU benchmark.');
      }
    } else if (!navigator.gpu) throw new Error('WebGPU unavailable');
    const errors = [];
    let device;
    const runner = expectCpu ? createWebGpuAxis() : createWebGpuAxis({
      gpu: { requestAdapter: async () => {
        const adapter = await navigator.gpu.requestAdapter();
        if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter) throw new Error('WebGPU hardware adapter unavailable');
        console.log('Adapter', adapter.info.vendor, adapter.info.architecture);
        return { info: adapter.info, requestDevice: async () => (device = await adapter.requestDevice()) };
      } },
      onError: error => errors.push(error.message)
    });
    const params = { colorModel: 'neutral-axis', imageType: 'negative' };
    const median = timings => timings.sort((a, b) => a - b)[Math.floor(timings.length / 2)].toFixed(2);
    function compare(expected, actual, label) {
      if (expected === actual) return;
      if (typeof expected !== 'object' || !actual) throw new Error(label + ': ' + expected + ' vs ' + actual);
      if (ArrayBuffer.isView(expected)) {
        if (expected.length !== actual.length) throw new Error(label + '.length');
        for (let i = 0; i < expected.length; i++) {
          if (expected[i] !== actual[i]) throw new Error(label + '[' + i + ']: ' + expected[i] + ' vs ' + actual[i]);
        }
        return;
      }
      for (const key of Object.keys(expected)) compare(expected[key], actual[key], label + '.' + key);
    }
    function check(expected, actual) {
      if (!actual) throw new Error(errors.join(' / ') || 'GPU fell back to CPU');
      compare(expected, actual, 'histograms');
      compare(channelLevelsFromHistograms(expected, params), channelLevelsFromHistograms(actual, params), 'levels');
    }
    function fixture(width, height, kind) {
      const data = new Uint16Array(new ArrayBuffer(width * height * 8 + 10), 10);
      let state = 231;
      const next = () => (state = Math.imul(state, 1664525) + 1013904223 | 0) >>> 16;
      for (let i = 0; i < width * height; i++) {
        const g = kind === 'hot' ? 64511 : kind === 'edges' ? i & 65535 : next();
        let r = g, b = g;
        if (kind === 'edges') {
          const k = i >> 16;
          const limit = Math.min(5120, 512 + .1 * g);
          const dr = [32, -32, -96, 96, 5120, -5120, Math.floor(limit), Math.ceil(limit), Math.floor(.8 * limit), Math.ceil(.8 * limit)][k % 10];
          r += dr;
          if (k >= 8) b -= dr;
        } else if (kind === 'colour') {
          r = next(); b = next();
        } else if (kind === 'neutrals') {
          r += (next() & 2047) - 1024;
          b += (next() & 2047) - 1024;
        }
        data[i * 4] = r;
        data[i * 4 + 1] = g;
        data[i * 4 + 2] = b;
        data[i * 4 + 3] = kind === 'clear' ? 0 : kind === 'hot' || kind === 'edges' ? 65535 : i % 47;
      }
      return { width, height, data };
    }
    const cpu = (image, crop) => accumulateAnalysisHistograms(image, crop, params, createAnalysisHistograms());
    let last;
    for (const [width, height, kind, padding = 0] of expectCpu ? [] : [
      [1024, 640, 'edges'], [23, 73, 'clear', 2],
      [641, 479, 'neutrals'], [1200, 800, 'neutrals', 95],
      [2048, 1024, 'colour', 7], [2048, 1024, 'neutrals', 7],
      [3689, 2421, 'neutrals', 71], [3073, 1511, 'hot']
    ]) {
      const image = fixture(width, height, kind);
      const crop = { left: padding, top: padding, width: width - padding * 2, height: height - padding * 2 };
      const start = performance.now();
      const first = await runner.histogram(image, crop);
      const elapsed = performance.now() - start;
      const reference = cpu(image, crop);
      check(reference, first);
      const c = [], g = [];
      let measured;
      const runCpu = () => {
        const t = performance.now();
        cpu(image, crop);
        c.push(performance.now() - t);
      };
      const runGpu = async () => {
        const t = performance.now();
        measured = await runner.histogram(image, crop);
        g.push(performance.now() - t);
      };
      for (let n = 0; n < repetitions; n++) {
        if (n % 2) { runCpu(); await runGpu(); } else { await runGpu(); runCpu(); }
        check(reference, measured);
      }
      console.log(kind, crop.width * crop.height, 'exact, first GPU', elapsed.toFixed(2), 'ms, medians CPU', median(c), 'GPU', median(g));
      last = [image, crop];
    }
    const { axisAccelerator } = await import('/src/pipeline/axisAccelerator.js');
    const { convertColorWithSilverCore: convert, analyzeSilverCorePreview, analyzeSilverCoreFrame, invalidateSilverCoreCache } =
      await import('/src/pipeline/silverAdapter.js');
    const { wedge } = await import('/test-fixtures/densityWedge.mjs');
    const { base } = await import('/test-fixtures/neutralAxisChart.mjs');
    const settings = { filmBase: base, filmType: 'color', colorModel: 'neutral-axis', borderBuffer: 0 };
    const scan = wedge('blue', 'crossover', { width: 1024, height: 768 });
    const options = { returnAnalysis: true, forceFullProcess: true };
    const roll = {};
    const levels = await analyzeSilverCoreFrame(scan, settings, 'color', roll);
    const ref = await convert(scan, settings, options);
    if (!ref.__analysis.channelData[0].densityResponse) throw new Error('No dye response measured');
    const start = performance.now();
    while (axisAccelerator.status === 'probing' && performance.now() - start < 6_000) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    console.log('Automatic analysis backend:', axisAccelerator.status);
    if (expectCpu && axisAccelerator.status !== 'cpu') throw new Error('CPU fallback not active');
    let jobs = 0;
    const checked = { request(image, params) {
      return runner.histogram(image, analysisBoundsFor(image.width, image.height, params)).then(result => {
        if (expectCpu && result) throw new Error('GPU result returned with no adapter');
        if (!expectCpu && !result) throw new Error('Missing GPU measurement');
        jobs++;
        return result;
      });
    } };
    for (const mode of ['transient', 'cached', 'reference', 'preview', 'analysisPreview']) {
      invalidateSilverCoreCache();
      const test = { returnAnalysis: true, forceFullProcess: mode === 'transient', axisAccelerator: checked };
      if (mode === 'reference' || mode === 'analysisPreview') test.analysisImageData = scan;
      if (mode === 'preview' || mode === 'analysisPreview') {
        test.preview = true;
        const measured = await analyzeSilverCorePreview(scan, settings, 'color', test);
        compare(ref.__analysis.channelData, measured.channelData, mode);
      }
      const actual = await convert(scan, settings, test);
      compare(ref.__analysis, actual.__analysis, mode + '.analysis');
      compare(ref.__image16.data, actual.__image16.data, mode + '.pixels');
    }
    if (jobs !== 5) throw new Error('Expected 5 one-time worker measurements, got ' + jobs);
    const actualRoll = {};
    compare(levels, await analyzeSilverCoreFrame(scan, settings, 'color', actualRoll), 'roll.levels');
    compare(roll, actualRoll, 'roll.evidence');
    axisAccelerator.dispose();
    console.log('5 worker paths, roll evidence, 16-bit density rendering exact');
    if (expectCpu) {
      runner.dispose();
      console.log('Unavailable hardware adapter: CPU fallback passed');
      return;
    }
    device.destroy();
    await device.lost;
    if (await runner.histogram(...last)) throw new Error('Lost device returned pixels');
    runner.dispose();
    console.log('Device loss fallback passed');
  }, { repetitions: Number(process.env.GPU_REPS || 7), expectCpu: process.argv.includes('--expect-cpu') });
} finally {
  await browser?.close();
  await server.close();
}
