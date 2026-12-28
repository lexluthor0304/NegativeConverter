// Writes the pages in negative2positive/content/pages as HTML. The words a visitor reads and the
// structured data for search engines are made from the same text, so they cannot drift apart.
//
//   node scripts/generate-search-pages.mjs           write the pages
//   node scripts/generate-search-pages.mjs --check   fail when a page on disk is out of date
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeLanguages } from '../negative2positive/content/home-languages.mjs';
import { searchPages, updated } from '../negative2positive/content/search-pages.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'negative2positive');
const site = 'https://negative-converter.tokugai.com';
const source = 'https://github.com/lexluthor0304/NegativeConverter';
const checking = process.argv.includes('--check');

const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// A heading may hold zero-width spaces, where a line of it may end.
const plain = heading => heading.replaceAll('\u200b', '');
const heading = page => esc(page.heading).replaceAll('\u200b', '<wbr>');
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const written = {
  en: (y, m, d) => `${d} ${months[m - 1]} ${y}`,
  'zh-Hans': (y, m, d) => `${y} 年 ${m} 月 ${d} 日`,
  ja: (y, m, d) => `${y} 年 ${m} 月 ${d} 日`,
};
const words = {
  en: {
    query: '', locale: 'en_US', skip: 'Skip to content', pages: 'Pages', languages: 'Languages', home: 'Home',
    guide: 'Guide', desktop: 'Desktop app', about: 'About', privacy: 'Privacy', open: 'Open the converter', get: 'Get the desktop app',
    faq: 'Questions', related: 'More guides', foot: (date, iso) => `Published by NeoAnalogLab. Updated <time datetime="${iso}">${date}</time>.`,
  },
  'zh-Hans': {
    alt: '灯箱上的彩色负片和放大镜下的正片', query: '?lang=zh', locale: 'zh_CN', skip: '跳到正文', pages: '页面', languages: '语言', home: '首页',
    guide: '英文指南', desktop: '桌面版', about: '关于（英文）', privacy: '隐私政策', open: '打开转换器', get: '下载桌面版',
    faq: '常见问题', related: '更多指南（英文）', foot: (date, iso) => `由 NeoAnalogLab 发布，更新于 <time datetime="${iso}">${date}</time>。`,
  },
  ja: {
    alt: 'ライトボックス上のカラーネガとルーペ越しのポジ画像', query: '?lang=ja', locale: 'ja_JP', skip: '本文へ', pages: 'ページ', languages: '言語', home: 'ホーム',
    guide: 'ガイド（英語）', desktop: 'デスクトップ版', about: 'このツールについて（英語）', privacy: 'プライバシー', open: '変換ツールを開く', get: 'デスクトップ版を入手',
    faq: 'よくある質問', related: 'そのほかのガイド（英語）', foot: (date, iso) => `公開元：NeoAnalogLab。最終更新：<time datetime="${iso}">${date}</time>`,
  },
};
const homes = Object.entries(homeLanguages).map(([code, label]) =>
  [code === 'zh' ? 'zh-Hans' : code, code === 'en' ? '/' : '/' + code + '/', label]);
const everyLanguage = [...homes, ['x-default', '/']];
const languageLinks = homes.map(([lang, href, label]) =>
  `<a href="${href}" lang="${lang}" hreflang="${lang}">${label}</a>`).join('');

// What lies on the light table beside the heading. It shows the subject and says nothing the
// text does not, so it is hidden from screen readers.
const photo = (name, side, frame) => `<img${frame === undefined ? '' : ` style="--frame: ${frame}"`} src="/src/assets/light-table/${name}-${side}.webp" width="1200" height="800" alt="" decoding="async">`;
const strip = (frames, kind = '') => `<div class="film-strip${kind && ` ${kind}`}" style="--frames: ${frames.length}">${frames.map(([name, side], i) => photo(name, side, i)).join('')}</div>`;
const besideNegative = (name, next) => `<div class="on-the-table" aria-hidden="true">${strip([[name, 'negative'], [next, 'negative']])}<div class="print">${photo(name, 'print')}</div></div>`;
const roll = ['stall', 'taxi', 'road'];
const pictures = {
  taxi: () => besideNegative('taxi', 'road'),
  stall: () => besideNegative('stall', 'taxi'),
  road: () => besideNegative('road', 'stall'),
  roll: () => `<div class="pieces" aria-hidden="true">${strip(roll.map(name => [name, 'negative']))}<div class="prints">${roll.map(name => `<div class="print">${photo(name, 'print')}</div>`).join('')}</div></div>`,
  slide: () => `<div class="pieces" aria-hidden="true">${strip([['road', 'print'], ['taxi', 'print'], ['stall', 'print']], 'slide')}</div>`,
  kinds: () => `<div class="pieces kinds" aria-hidden="true">${strip(roll.map(name => [name, 'negative']))}<span>Color negative</span>${strip(roll.map(name => [name, 'print']), 'grey')}<span>Black-and-white negative</span>${strip(roll.map(name => [name, 'print']), 'slide')}<span>Slide</span></div>`,
  border: () => '<div class="bordered" aria-hidden="true"><img src="/src/assets/light-table/framed.webp" width="1200" height="885" alt="" decoding="async"></div>',
  app: () => '<div class="screen"><img src="/src/assets/light-table/app.webp" width="1600" height="1000" alt="Negative Converter with a roll of twelve photos open" decoding="async"></div>',
};

const stepList = steps => `<ol class="steps">\n${steps.map(([name, text]) => `<li><strong>${esc(name)}</strong>${esc(text)}</li>`).join('\n')}\n</ol>`;
// A phone has no room for three columns: there each cell stands under the row's name with the
// heading of its column, which it therefore carries.
const tables = html => html.replace(/<table>.*?<\/table>/gs, table => {
  const heads = [...table.matchAll(/<th>(.*?)<\/th>/gs)].map(match => match[1]);
  if (heads.length < 3) return `<div class="table">${table}</div>`;
  const rows = table.replace(/<tr>(?=<td>).*?<\/tr>/gs, row => {
    let column = 0;
    return row.replace(/<td>/g, () => column++ ? `<td data-head="${esc(heads[column - 1])}">` : '<td>');
  });
  return `<div class="table many">${rows}</div>`;
});

function structuredData(page, ui, url) {
  const org = { '@id': `${site}/#org` };
  const graph = [
    {
      '@type': page.homeAlternate ? 'WebPage' : 'Article', '@id': `${url}#article`, headline: plain(page.heading), name: plain(page.heading),
      description: page.description, url, inLanguage: page.lang, datePublished: page.published, dateModified: page.modified || updated,
      mainEntityOfPage: url, author: org, publisher: org, image: `${site}/og-cover.png`, isAccessibleForFree: true,
      ...(page.about && { about: page.about }),
    },
    { '@type': 'Organization', '@id': `${site}/#org`, name: 'NeoAnalogLab', url: `${site}/about.html`, sameAs: [source] },
    {
      '@type': 'BreadcrumbList', '@id': `${url}#breadcrumbs`, itemListElement: [
        { '@type': 'ListItem', position: 1, name: ui.home, item: `${site}/` },
        { '@type': 'ListItem', position: 2, name: plain(page.heading), item: url },
      ],
    },
    {
      '@type': 'FAQPage', '@id': `${url}#faq`, inLanguage: page.lang,
      mainEntity: page.faqs.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })),
    },
  ];
  if (page.homeAlternate) {
    graph[0].about = { '@id': site + '/#app' };
    graph.push({
      '@type': 'WebApplication', '@id': site + '/#app', name: 'Negative Converter',
      url: site + '/', description: page.lead, inLanguage: homes.map(([lang]) => lang),
      applicationCategory: 'MultimediaApplication', operatingSystem: 'Web',
      publisher: org, isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    });
  }
  if (page.howTo) {
    graph.splice(1, 0, {
      '@type': 'HowTo', '@id': `${url}#howto`, name: page.howTo.name, inLanguage: page.lang, ...(page.howTo.time && { totalTime: page.howTo.time }),
      estimatedCost: { '@type': 'MonetaryAmount', currency: 'USD', value: '0' },
      tool: [{ '@type': 'HowToTool', name: 'Negative Converter' }],
      step: page.howTo.steps.map(([name, text], i) => ({ '@type': 'HowToStep', position: i + 1, name, text })),
    });
  }
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2).replace(/</g, '\\u003c');
}

function render(page) {
  const ui = page.ui || words[page.lang];
  const modified = page.modified || updated;
  const footer = ui.foot
    ? ui.foot(written[page.lang](...modified.split('-').map(Number)), modified)
    : `NeoAnalogLab · <time datetime="${modified}">${modified}</time>`;
  const path = `/${page.path.replace(/index\.html$/, '')}`;
  const url = site + path;
  const up = page.path.includes('/') ? '../' : './';
  const alternates = page.homeAlternate ? everyLanguage : [[page.lang, path], ['x-default', path]];
  const related = page.homeAlternate ? searchPages.filter(other => other.lang === 'en' && other.path !== 'about.html') : page.related.map(to => searchPages.find(other => other.path === to));
  const section = ([title, html], i) => `      <section class="text-section" id="section-${i + 1}">
        <h2>${esc(title)}</h2>
        <div>${html === 'steps' ? stepList(page.howTo.steps) : tables(html.trim())}</div>
      </section>`;
  return `<!DOCTYPE html>
<html lang="${page.lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(page.title)}</title>
  <meta name="description" content="${esc(page.description)}">
  <meta name="author" content="NeoAnalogLab">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
  <link rel="canonical" href="${url}">
${alternates.map(([lang, href]) => `  <link rel="alternate" hreflang="${lang}" href="${site + href}">`).join('\n')}
  <link rel="stylesheet" href="/src/styles/pages.css">
  <meta property="og:type" content="${page.homeAlternate ? 'website' : 'article'}">
  <meta property="og:site_name" content="Negative Converter by NeoAnalogLab">
  <meta property="og:title" content="${esc(page.title)}">
  <meta property="og:description" content="${esc(page.description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${site}/og-cover.png">
  <meta property="og:image:alt" content="${esc(ui.alt || 'Color negatives on a light table, seen as photos through a loupe')}">
  <meta property="og:locale" content="${ui.locale}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(page.title)}">
  <meta name="twitter:description" content="${esc(page.description)}">
  <meta name="twitter:image" content="${site}/og-cover.png">
  <meta name="theme-color" content="#f7f8f8">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <script type="application/ld+json">
${structuredData(page, ui, url)}
  </script>
  <script type="module" src="${up}src/app/analytics.js"></script>
</head>
<body>
  <a class="skip-link" href="#content">${ui.skip}</a>
  <header class="page-top">
    <a class="brand" href="/${ui.query}">NeoAnalogLab<span>Negative Converter</span></a>
    <nav aria-label="${ui.pages}"><a href="/guide.html">${ui.guide}</a><a href="/download.html${ui.query}">${ui.desktop}</a><a href="${source}">GitHub</a></nav>
    <a class="button" href="/${ui.query}">${ui.open}</a>
  </header>
  <main id="content">
    <article>
      <header class="opening">
        <div>
          <h1>${heading(page)}</h1>
          <p class="lead">${esc(page.lead)}</p>
          <p class="actions"><a class="button" href="/${ui.query}">${ui.open}</a><a href="/download.html${ui.query}">${ui.get}</a></p>
        </div>
${page.picture ? `        ${pictures[page.picture]()}\n` : ''}      </header>
${page.sections.map(section).join('\n')}
      <section class="text-section" id="faq">
        <h2>${ui.faq}</h2>
        <div>
${page.faqs.map(([question, answer]) => `          <h3>${esc(question)}</h3>\n          <p>${esc(answer)}</p>`).join('\n')}
        </div>
      </section>
      <section class="text-section" id="related">
        <h2>${ui.related}</h2>
        <ul class="guides" lang="en">
${related.map(other => `          <li><a href="/${other.path}">${heading(other)}</a>${esc(other.summary)}</li>`).join('\n')}
        </ul>
      </section>
    </article>
  </main>
  <footer class="page-foot">
    <p>${footer}</p>
    <nav aria-label="${ui.languages}"><a href="/about.html">${ui.about}</a><a href="/privacy.html${page.ui ? '?lang=en' : ui.query}">${ui.privacy}</a>${languageLinks}</nav>
  </footer>
</body>
</html>
`;
}

const stale = [];
for (const page of searchPages) {
  const target = resolve(root, page.path);
  const html = render(page);
  if (checking) {
    let current = '';
    try { current = readFileSync(target, 'utf8'); } catch { /* not written yet */ }
    if (current !== html) stale.push(page.path);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, html);
  }
}
if (stale.length) {
  console.error(`Out of date, run npm run seo:generate: ${stale.join(', ')}`);
  process.exit(1);
}
console.log(`Search pages: ${searchPages.length} ${checking ? 'in sync' : 'generated'}`);
