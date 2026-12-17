// Local, self-contained review of repository fixtures. No user images or uploads.
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';

const server = await createServer({ configFile: 'negative2positive/vite.config.js', server: { host: '127.0.0.1', port: 5289 } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage();
  const origin = server.resolvedUrls.local[0];
  await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
  await page.goto(origin + 'about.html');
  const sections = [];
  for (const name of ['store-negative.jpg', 'negative-gradient-16.png', 'blue', 'green', 'amber', 'neutral']) {
    const result = await page.evaluate(async name => {
      const { autoDetectFilmBase } = await import('/src/app/filmBaseDetection.js');
      const { convertColorWithSilverCore, analyzeSilverCoreFrame } = await import('/src/pipeline/silverAdapter.js');
      const { toImageData8 } = await import('/src/silvercore/util/image16.js');
      const { chart, base } = await import('/test-fixtures/neutralAxisChart.mjs');
      const { loadPngFile } = await import('/src/app/pngFileLoader.js');
      function canvas(width, height) {
        const el = document.createElement('canvas');
        el.width = width;
        el.height = height;
        return el.getContext('2d');
      }
      function thumb(image) {
        const original = canvas(image.width, image.height);
        original.putImageData(image, 0, 0);
        const factor = Math.min(1, 1000 / Math.max(image.width, image.height));
        const small = canvas(Math.round(image.width * factor), Math.round(image.height * factor));
        small.imageSmoothingQuality = 'high';
        small.drawImage(original.canvas, 0, 0, small.canvas.width, small.canvas.height);
        return small.canvas.toDataURL();
      }
      let image;
      if (name.endsWith('.jpg')) {
        const bitmap = await createImageBitmap(await (await fetch('/test-fixtures/' + name)).blob());
        const ctx = canvas(bitmap.width, bitmap.height);
        ctx.drawImage(bitmap, 0, 0);
        image = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        bitmap.close();
      } else if (name.endsWith('.png')) {
        image = loadPngFile(await (await fetch('/test-fixtures/' + name)).arrayBuffer());
      } else {
        const plane = chart(name);
        image = toImageData8(plane);
        image.__image16 = plane;
      }
      const settings = name.includes('.') ? { filmBase: autoDetectFilmBase(image), borderBuffer: 10 } : { filmBase: base, borderBuffer: 0 };
      const images = [thumb(image)];
      const levels = [];
      for (const colorModel of ['standard', 'neutral-axis']) {
        const params = { ...settings, colorModel };
        levels.push(await analyzeSilverCoreFrame(image, params));
        const out = await convertColorWithSilverCore(image, params, { forceFullProcess: true });
        images.push(thumb(out));
      }
      const fallback = levels[0].every((v, i) => ['blackPointOrigin', 'whitePointOrigin', 'meanPoint'].every(k => v[k] === levels[1][i][k]));
      return { images, fallback, width: image.width, height: image.height };
    }, name);
    const label = result.fallback ? '分通道回退' : '中性轴拟合';
    console.log(name, result.width, result.height, label);
    sections.push(`<section><h2>${name} · ${result.width} × ${result.height} · ${label}</h2>
      <div>${result.images.map((src, i) => `<figure><figcaption>${['底片', '标准', '中性轴'][i]}</figcaption><img src="${src}"></figure>`).join('')}</div></section>`);
  }
  await mkdir('output', { recursive: true });
  await writeFile('output/negative-models.html', `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>负片转换对照</title><style>body{margin:4vw;background:#171718;color:#ece9e4;font:16px/1.6 system-ui}h2{font-size:17px;font-weight:500}div{display:grid;grid-template-columns:repeat(3,1fr);gap:1vw}figure{margin:0}img{width:100%}figcaption{color:#dcc299}section{border-top:1px solid #454545;margin:2rem 0}p{max-width:56em;color:#ccc}@media(max-width:650px){div{grid-template-columns:1fr}}</style>
  <h1>负片转换对照</h1><p>前两组为仓库中的商店底片与合成渐变，自动估计片基，四边各排除 10% 做分析。后四组为合成测试，使用已知片基，左侧四分之一是灰阶。两种模式共用片基和构图。展示转换引擎输出的缩略图，未叠加编辑器后续白平衡或手工调色。回退表示使用标准分通道分析，中性轴模式不附加标准模式的蓝色色相调整。</p>
  ${sections.join('')}</html>`);
} finally {
  await browser?.close();
  await server.close();
}
