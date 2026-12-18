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
      const { autoDetectFilmBase } = await import('/src/analysis/filmBaseDetection.js');
      const { convertColorWithSilverCore, analyzeSilverCoreFrame } = await import('/src/pipeline/silverAdapter.js');
      const { toImageData8 } = await import('/src/silvercore/util/image16.js');
      const { chart, base, measure } = await import('/test-fixtures/neutralAxisChart.mjs');
      const { loadPngFile } = await import('/src/codecs/pngFileLoader.js');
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
      const levels = [], errors = [];
      for (const colorModel of ['standard', 'neutral-axis']) {
        const params = { ...settings, colorModel };
        levels.push(await analyzeSilverCoreFrame(image, params));
        const out = await convertColorWithSilverCore(image, params, { forceFullProcess: true });
        images.push(thumb(out));
        if (!name.includes('.')) errors.push(measure(out.__image16).mean.toFixed(2));
      }
      const fallback = levels[0].every((v, i) => ['blackPointOrigin', 'whitePointOrigin', 'meanPoint'].every(k => v[k] === levels[1][i][k]));
      return { images, errors, fallback, width: image.width, height: image.height };
    }, name);
    const label = result.fallback ? '分通道回退' : '中性轴拟合';
    console.log(name, result.width, result.height, label);
    const title = ({ blue: '大面积蓝色', green: '大面积绿色', amber: '大面积琥珀色', neutral: '纯灰阶',
      'store-negative.jpg': '实拍彩色负片', 'negative-gradient-16.png': '16 位渐变' })[name];
    const error = result.errors.length ? '左侧灰阶平均通道差 ' + result.errors.join(' → ') : name;
    sections.push(`<section><header><h2>${title}</h2><small>${result.width} × ${result.height}　·　${label}</small>
      <button>滑动对比</button></header><p>${error}</p>
      <div class="grid">${result.images.map((src, i) => {
        const caption = ['底片', '标准', '中性轴'][i];
        return `<figure><figcaption>${caption}</figcaption><img alt="${title} · ${caption}" src="${src}"></figure>`;
      }).join('')}</div></section>`);
  }
  await mkdir('output', { recursive: true });
  await writeFile('output/negative-models.html', `<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>负片转换对照</title><style>
  *{box-sizing:border-box}body{margin:4vw auto;padding:0 4vw;max-width:1520px;background:#171718;color:#ece9e4;font:16px/1.6 system-ui}
  header{display:flex;gap:1em;align-items:center;flex-wrap:wrap}small{color:#bbb}h2{font-size:20px;font-weight:550;margin:0}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:1vw}figure{margin:0}img{display:block;width:100%}figcaption{color:#dcc299;margin-bottom:6px}
  section{border-top:1px solid #454545;margin:2rem 0;padding-top:1.4rem}p{max-width:56em;color:#ccc}section p{font-size:14px;margin:.3rem 0 1.3rem}
  button{font:inherit;font-size:14px;color:#ffdfb4;background:#342c23;cursor:pointer;border:1px solid #7d6343;border-radius:6px;padding:.3em 1em;margin-left:auto}
  button:hover{background:#56442e}dialog{background:#1c1c1c;color:white;border:1px solid #555;border-radius:8px;width:min(94vw,80vh,1060px)}
  dialog::backdrop{background:#000c}dialog header{margin-bottom:1em}.pair{position:relative}.pair img+img{position:absolute;inset:0;clip-path:inset(0 0 0 var(--split,50%))}
  .pair:after{position:absolute;content:"";inset:0 auto 0 var(--split,50%);width:2px;background:#ffdfb4}input{width:100%;accent-color:#f7c37a;margin:1em 0 0}
  @media(max-width:650px){.grid{grid-template-columns:1fr;gap:1rem}header{gap:.4em}small{order:3;width:100%}}</style>
  <h1>负片转换对照</h1>
  <p>第一组是实拍底片，第二组是合成渐变。两组都自动估计片基，分析时排除四边各 10%。其余四组使用已知片基，重点看左侧四分之一的灰阶有没有染上颜色。平均通道差按 8 位刻度计算，越接近零越中性。</p>
  <p>对照图来自转换引擎，未叠加后续白平衡或手动调色。若灰阶证据不足，中性轴会回退到分通道分析，并保留自身的色相设置。点击“滑动对比”可在同一位置查看两种结果。</p>
  ${sections.join('')}
  <dialog aria-label="转换对照"><header>左侧为标准　右侧为中性轴<button>关闭</button></header>
  <div class="pair"><img alt="标准"><img alt="中性轴"></div><input type="range" aria-label="对比分界" value="50"></dialog>
  <script>
  const modal=document.querySelector('dialog'), pair=modal.querySelector('.pair'), range=modal.querySelector('input');
  range.oninput=()=>pair.style.setProperty('--split',range.value+'%');
  modal.querySelector('button').onclick=()=>modal.close();
  document.querySelectorAll('section').forEach(section=>{
    section.querySelector('button').onclick=()=>{
      const imgs=section.querySelectorAll('img');
      pair.children[0].src=imgs[1].src;
      pair.children[1].src=imgs[2].src;
      range.value=50;range.oninput();modal.showModal();range.focus();
    };
  });
  </script></html>`);
} finally {
  await browser?.close();
  await server.close();
}
