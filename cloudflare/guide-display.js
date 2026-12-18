// Loaded only via serveGuide. The pages contain articles, never the editor.
// The fixed unit follows every control and link, so loading or losing it
// cannot move the article or its navigation.
const footer = document.querySelector('body > footer');
const client = 'ca-pub-1069480025527043';

function allowed() {
  if (location.origin !== 'https://negative-converter.tokugai.com' || window !== top
      || window.__TAURI__ || !footer || document.documentElement.clientWidth < 352
      || navigator.globalPrivacyControl || navigator.doNotTrack === '1' || navigator.connection?.saveData
      || matchMedia('(prefers-reduced-data: reduce)').matches || !navigator.onLine) return false;
  try {
    return localStorage.getItem('nc_hide_guide_ads_v1') !== '1';
  } catch {
    return false;
  }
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
  // A fixed-height parent keeps mobile size optimization from expanding
  // this unit. Leave overflow alone so creatives are never cropped.
  const frame = document.createElement('div');
  frame.style.cssText = 'width:320px;height:50px';
  const slot = document.createElement('ins');
  slot.className = 'adsbygoogle';
  slot.style.cssText = 'display:inline-block;width:320px;height:50px';
  slot.dataset.adClient = client;
  slot.dataset.adSlot = '6608793497';
  frame.append(slot);
  area.append(label, frame);
  footer.after(area);

  const status = new MutationObserver(() => {
    const value = slot.dataset.adStatus;
    if (!value) return;
    status.disconnect();
    if (value === 'unfilled') area.remove();
    else label.style.visibility = 'visible';
  });
  status.observe(slot, { attributes: true, attributeFilter: ['data-ad-status'] });
  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch {
    status.disconnect();
    if (!slot.dataset.adStatus) area.remove();
  }
}

function load() {
  if (!allowed() || document.querySelector('ins.adsbygoogle,script[src^="https://pagead2.googlesyndication.com/"]')) return;
  // This applies to the entire tag, including the first request.
  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.dataset.privacyTreatments = 'disablePersonalization';
  script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + client;
  script.onload = display;
  script.onerror = () => script.remove();
  document.head.append(script);
}

if (allowed() && 'IntersectionObserver' in window) {
  let near = false;
  const tryOnce = () => {
    if (!near || document.visibilityState !== 'visible') return;
    observer.disconnect();
    document.removeEventListener('visibilitychange', tryOnce);
    load();
  };
  const observer = new IntersectionObserver(([entry]) => {
    near = entry.isIntersecting;
    tryOnce();
  }, { rootMargin: '0px 0px 240px 0px' });
  document.addEventListener('visibilitychange', tryOnce);
  observer.observe(footer);
}
