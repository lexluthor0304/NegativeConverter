// Optional, explicitly supplied Play Raw samples. Never scan the user's
// directories or fetch a sample in the app. Keep original and output local.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
import { toImageData8 } from '../negative2positive/src/silvercore/util/image16.js';

const examples = [
  ['43472.NEF', '10-1.NEF', 'Joachim Braun', 'negadoctor-color-negative/43472', 'fe3ab721a372c5455915bfba7d97f435f687092b9d49b825845c808550a44137'],
  ['20293.cr2', '1997_0001.cr2', 'Hans Petter (hpbirkeland)', 'negatives-and-color-profiles/20293', '56f30d06a9b85de00b99ac092533321502a59c8ffa096c516330e17f56c76749'],
  ['16916.cr2', 'IMG_7221.cr2', 'Gustavo Adolfo', 'negative-bumba-meu-boi/16916', 'a806677e8be4857beca3780ca3d9bdcda06f26a71148d5f1f1fd4743a4f6cd01'],
  ['16778.cr2', 'IMG_7291.cr2', 'Gustavo Adolfo', 'deeply-messed-up-negative/16778', '01afa93f2901e6ca7e83483b0b500b1f6b2a362e45e8186d3df592cb4572f6c6'],
];

export async function* verifiedFilmSamples(directory) {
  for (const [file, id, author, topic, sha256] of examples) {
    const input = resolve(directory, file);
    if (createHash('sha256').update(await readFile(input)).digest('hex') !== sha256) throw new Error('Unexpected sample ' + file);
    yield { input, id, credit: {
      author, source: 'https://discuss.pixls.us/t/' + topic, sha256,
      license: 'https://creativecommons.org/licenses/by-sa/4.0/',
    } };
  }
}

export async function* readFilmScans(directory) {
  const server = await createServer({ configFile: 'negative2positive/vite.config.js',
    server: { host: '127.0.0.1', port: 5291, strictPort: false, hmr: false }, logLevel: 'error' });
  let browser;
  try {
    await server.listen();
    const origin = new URL(server.resolvedUrls.local[0]).origin;
    browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
    for await (const { input, id, credit } of verifiedFilmSamples(directory)) {
      const page = await browser.newPage();
      await page.context().route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin || route.request().method() !== 'GET') return route.abort();
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><input type="file">' });
        return route.continue();
      });
      await page.goto(origin);
      await page.locator('input').setInputFiles(input);
      const { width, height, samples } = await page.evaluate(async () => {
        const { loadRawFile } = await import('/src/codecs/rawFileLoader.js');
        const { downsampleImageDataForMaxDim } = await import('/src/runtime/imageDataOps.js');
        const source = document.querySelector('input').files[0];
        const decoded = await loadRawFile(await source.arrayBuffer(), source.name, { requireSensor: true });
        const { width, height, data } = downsampleImageDataForMaxDim(decoded, 2100).__image16;
        const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
        return { width, height, samples: btoa(binary) };
      });
      await page.close();
      const bytes = Buffer.from(samples, 'base64');
      const plane = { width, height, data: new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2) };
      const image = toImageData8(plane);
      image.__image16 = plane;
      yield { id, image, credit: {
        ...credit,
        changes: 'LibRaw RGB16, downsampling, film-base estimation and inversion. Adapted under CC BY-SA 4.0.'
      } };
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}
