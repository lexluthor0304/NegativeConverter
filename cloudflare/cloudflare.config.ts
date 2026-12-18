import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './worker.js' with { type: 'cf-worker' };
import { guidePaths } from './guide-ads.js';

export default defineConfig({
  worker: {
    name: 'negative-converter-web',
    entrypoint,
    workersDev: false,
    triggers: [
      triggers.fetch({ pattern: 'negative-converter.tokugai.com/*', zone: 'tokugai.com' }),
    ],
    compatibilityDate: '2026-10-01',
    compatibilityFlags: ['nodejs_compat'],
    assets: {
      htmlHandling: 'none',
      runWorkerFirst: ['/index.html', '/ja/index.html', '/zh/index.html', '/', ...guidePaths],
    },
    env: {
      ASSETS: bindings.assets(),
      DESKTOP_USAGE: bindings.analyticsEngineDataset({ name: 'nc_desktop_usage' }),
      DESKTOP_USAGE_LIMIT: bindings.rateLimit({
        namespace: '984322061', simple: { limit: 60, period: 60 },
      }),
    },
  },
});
