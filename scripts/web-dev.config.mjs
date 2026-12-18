import { fileURLToPath } from 'node:url';
import { normalizePath } from 'vite';
import base from '../negative2positive/vite.config.js';

// Only the web dev server gets the local layout sample. Keep Tauri and
// production builds on the unmodified base config.
const display = normalizePath(fileURLToPath(new URL('../cloudflare/studio-display.js', import.meta.url)));
export default {
  ...base,
  plugins: [...base.plugins, {
    name: 'nc-web-header-sample',
    apply: 'serve',
    transformIndexHtml(_, { path }) {
      if (path !== '/index.html') return;
      return [{ tag: 'script', attrs: { type: 'module', src: '/@fs/' + display }, injectTo: 'body' }];
    },
  }],
};
