const client = 'ca-pub-1069480025527043';

export function readerAllowsAds() {
  if (window !== top
      || window.__TAURI__ || window.__TAURI_INTERNALS__
      || navigator.globalPrivacyControl || navigator.doNotTrack === '1' || navigator.connection?.saveData
      || matchMedia('(prefers-reduced-data: reduce)').matches || !navigator.onLine) return false;
  try {
    return localStorage.getItem('nc_hide_guide_ads_v1') !== '1';
  } catch {
    return false;
  }
}

export function renderUnit(area, label) {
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
  area.append(frame);

  const status = new MutationObserver(() => {
    const value = slot.dataset.adStatus;
    if (!value) return;
    status.disconnect();
    if (value === 'unfilled') area.remove();
    else if (label) label.style.visibility = 'visible';
  });
  status.observe(slot, { attributes: true, attributeFilter: ['data-ad-status'] });
  try {
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  } catch {
    status.disconnect();
    if (!slot.dataset.adStatus) area.remove();
  }
}

export function loadUnit(display, onError = () => {}) {
  if (location.origin !== 'https://negative-converter.tokugai.com' || !readerAllowsAds()
      || document.querySelector('ins.adsbygoogle,script[src^="https://pagead2.googlesyndication.com/"]')) {
    onError();
    return;
  }
  // This applies to the entire tag, including the first request.
  const script = document.createElement('script');
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.dataset.privacyTreatments = 'disablePersonalization';
  script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + client;
  script.onload = display;
  script.onerror = () => { script.remove(); onError(); };
  document.head.append(script);
}
