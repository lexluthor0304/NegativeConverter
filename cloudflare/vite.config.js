import { cloudflare } from '@cloudflare/vite-plugin';

export default {
  preview: { cors: false },
  publicDir: 'build/site',
  plugins: [cloudflare()],
};
