import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './worker.js' with { type: 'cf-worker' };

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
    assets: { htmlHandling: 'none', runWorkerFirst: ['/index.html', '/ja/index.html', '/zh/index.html'] },
    env: { ASSETS: bindings.assets() },
  },
});
