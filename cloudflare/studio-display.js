import { readerAllowsAds, loadUnit, renderUnit } from './display-unit.js';

const sample = import.meta.env?.DEV && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const wide = matchMedia('(min-width: 1100px) and (pointer: fine)');

function attach(header, actions) {
  const brand = header.querySelector('.studio-brand');
  const progress = header.querySelector('.header-export-progress');
  const links = header.querySelector('.studio-public-links');
  const style = document.createElement('style');
  style.textContent = '#studioHeader:has(> .studio-header-ad){min-height:55px;padding-block:2px}';
  document.head.append(style);
  const area = document.createElement('aside');
  area.className = 'studio-header-ad';
  area.setAttribute('aria-label', 'Advertisements');
  area.style.cssText = 'width:320px;height:50px;flex:none;margin-inline:auto;line-height:0';
  if (sample) {
    area.style.cssText += ';display:flex;align-items:center;justify-content:center;gap:14px;pointer-events:none;user-select:none;background:#292b2c;color:#e7e2d9;box-shadow:inset 0 0 0 1px #474949;font:11px/1 system-ui';
    area.innerHTML = '<span style="color:#bfc0c1">广告示例</span><span style="height:14px;border-left:1px solid #555"></span><b style="font:500 14px/1 ui-monospace,monospace;letter-spacing:.04em">320 × 50</b>';
  }

  // Measure the gap itself: localized controls and browser zoom change it.
  // Keep at least 56px clear of the interactive elements on either side.
  function fits() {
    return wide.matches && document.documentElement.classList.contains('shell-web')
      && document.body.classList.contains('studio-loaded') && !progress?.offsetWidth && !links?.offsetWidth
      && actions.getBoundingClientRect().left - brand.getBoundingClientRect().right >= 432
      && readerAllowsAds();
  }

  let requested = false;
  function update() {
    if (!fits()) {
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
  for (const node of [header, brand, actions, progress, links]) if (node) sizes.observe(node);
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
