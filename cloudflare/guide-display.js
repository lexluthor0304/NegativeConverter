import { readerAllowsAds, loadUnit, renderUnit } from './display-unit.js';

const footer = document.querySelector('body > footer');
function allowed() {
  return footer && document.documentElement.clientWidth >= 352 && readerAllowsAds();
}

function display() {
  // Recheck after the async download (privacy preference, resize, navigation).
  if (!allowed() || document.visibilityState !== 'visible') return;
  const area = document.createElement('aside');
  area.setAttribute('aria-label', 'Advertisements');
  area.style.cssText = 'width:320px;margin:36px auto 40px;text-align:center;line-height:0';
  const label = document.createElement('div');
  label.textContent = 'Advertisements';
  label.style.cssText = 'visibility:hidden;margin-bottom:8px;color:#aaa;font:11px/16px system-ui;letter-spacing:.04em';
  area.append(label);
  footer.after(area);
  renderUnit(area, label);
}

if (allowed() && 'IntersectionObserver' in window) {
  let near = false;
  const tryOnce = () => {
    if (!near || document.visibilityState !== 'visible') return;
    observer.disconnect();
    document.removeEventListener('visibilitychange', tryOnce);
    if (allowed()) loadUnit(display);
  };
  const observer = new IntersectionObserver(([entry]) => {
    near = entry.isIntersecting;
    tryOnce();
  }, { rootMargin: '0px 0px 240px 0px' });
  document.addEventListener('visibilitychange', tryOnce);
  observer.observe(footer);
}
