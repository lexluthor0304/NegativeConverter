import { readerAllowsAds, loadUnit, renderUnit } from './display-unit.js';

const sample = import.meta.env?.DEV && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const wide = matchMedia('(min-width: 1100px) and (pointer: fine)');

function attach(header, actions) {
  // In a small window this line stands over the print instead of in the bar.
  const now = document.getElementById('studioNow');
  const tools = header.querySelector('.studio-bar-tools');
  const progress = header.querySelector('.header-export-progress');
  const links = header.querySelector('.studio-public-links');
  // What gives way when the bar is full: first the words of two buttons that keep their icons,
  // then in `now` the file's name, and the notice in its place, and the button of a border preview.
  const yielding = new Set(now.querySelectorAll('.studio-title, #studioFrameNotice, #studioBorderPreviewOff'));
  const words = [...header.querySelectorAll('#studioToggleLightTable > span, #studioAdd > span')];
  // The unit stands between the tools and the actions. The bar has this shape as soon as a unit
  // may come, and keeps it when none does or it goes; and the column of the file's name is as
  // wide for every name. So nothing moves, neither a control under the pointer nor the unit.
  const style = document.createElement('style');
  style.textContent = '#studioHeader.with-ad{min-height:55px;padding-block:2px;column-gap:8px;grid-template-columns:minmax(0,clamp(200px,17vw,360px)) auto minmax(432px,1fr) max-content}'
    + '#studioHeader.with-ad>.studio-header-ad{grid-column:3}#studioHeader.with-ad>.studio-actions{grid-column:4}'
    + '#studioHeader.with-ad .studio-now:has(#studioFrameNotice:not([hidden])) .studio-title{display:none}'
    + '#studioHeader.with-ad #studioFrameNotice{min-width:0}'
    + '#studioHeader.with-ad.tight :is(#studioToggleLightTable>span,#studioAdd>span),#studioHeader.with-ad.bare .studio-title{position:absolute;visibility:hidden}'
    // What then has no place in the bar, and has to be read, lies on the corner of the print.
    + '#studioHeader.with-ad.bare :is(#studioFrameNotice,#studioBorderPreviewOff,#studioStatus[data-state=failed]){visibility:visible;position:absolute;top:calc(100% + 14px);left:14px;padding:0 10px;line-height:28px;border-radius:var(--round);background:var(--w1)}'
    + '#studioHeader.with-ad.bare #studioFrameNotice:not([hidden])~#studioBorderPreviewOff{top:calc(100% + 50px)}'
    + '#studioHeader.with-ad.bare .studio-title:has([data-state=failed]){position:static}';
  document.head.append(style);
  const area = document.createElement('aside');
  area.className = 'studio-header-ad';
  area.setAttribute('aria-label', 'Advertisements');
  area.style.cssText = 'width:320px;height:50px;flex:none;margin-inline:auto;line-height:0';
  if (sample) {
    area.style.cssText += ';display:flex;align-items:center;justify-content:center;gap:14px;pointer-events:none;user-select:none;background:#292b2c;color:#e7e2d9;box-shadow:inset 0 0 0 1px #474949;font:11px/1 system-ui';
    area.innerHTML = '<span style="color:#bfc0c1">广告示例</span><span style="height:14px;border-left:1px solid #555"></span><b style="font:500 14px/1 ui-monospace,monospace;letter-spacing:.04em">320 × 50</b>';
  }

  // Measure the room itself: localized controls and browser zoom change it. It is the same with
  // and without the unit, and counts neither the file's name nor, when `tight`, the words. A
  // narrow window has the tools under the print, and no room here.
  function room(tight) {
    if (!tools.offsetWidth) return 0;
    const space = (element, key = 'columnGap') => parseFloat(getComputedStyle(element)[key]) || 0;
    let taken = tools.offsetWidth + actions.offsetWidth + 3 * 8 + space(header, 'paddingLeft') + space(header, 'paddingRight');
    for (const node of now.children) if (!yielding.has(node) && node.offsetWidth) taken += node.offsetWidth + space(now);
    if (tight !== header.matches('.with-ad.tight')) {
      const spoken = words.reduce((sum, word) => sum + word.offsetWidth + space(word.parentElement), 0);
      taken += tight ? -spoken : spoken;
    }
    return header.clientWidth - taken;
  }
  // At least 56px clear of the interactive elements on either side of 320.
  function fits() {
    return wide.matches && document.documentElement.classList.contains('shell-web')
      && document.body.classList.contains('studio-loaded') && !progress?.offsetWidth && !links?.offsetWidth
      && room(true) >= 432 && readerAllowsAds();
  }

  // A name of which this much shows can be told from the others.
  const NAME = 110;
  let requested = false;
  function update() {
    const fit = fits(), tight = fit && room(false) < 432 + NAME, bare = tight && room(true) < 432 + NAME;
    header.classList.toggle('tight', tight);
    header.classList.toggle('bare', bare);
    header.classList.toggle('with-ad', fit);
    if (!fit) {
      area.remove();
      return;
    }
    if (requested || area.isConnected || document.visibilityState !== 'visible'
        || !document.body.matches('.studio-ready:not([data-studio-busy])')) return;
    header.insertBefore(area, actions);
    if (sample) return;
    // Never refresh or move a served unit on resize or photo changes.
    requested = true;
    loadUnit(() => {
      if (!area.isConnected || !fits() || document.visibilityState !== 'visible') return area.remove();
      renderUnit(area);
    }, () => area.remove());
  }

  const sizes = new ResizeObserver(update);
  for (const node of [header, now, tools, actions, progress, links]) if (node) sizes.observe(node);
  new MutationObserver(update).observe(document.body, { attributeFilter: ['class', 'data-studio-busy'] });
  wide.addEventListener('change', update);
  document.addEventListener('visibilitychange', update);
  window.addEventListener('storage', update);
  update();
}

// Studio replaces the initial placeholder header during startup.
function mount() {
  const header = document.querySelector('#studioHeader');
  const actions = header?.querySelector('.studio-actions');
  if (!actions) return;
  startup.disconnect();
  attach(header, actions);
}
const startup = new MutationObserver(mount);
startup.observe(document.body, { childList: true, subtree: true });
mount();
