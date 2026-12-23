// privacy.html: the reader's language, and the switch that hides the ads of the website in this
// browser. The Worker's ad module (cloudflare/display-unit.js) reads the same key.
import { followLanguage } from './pageLanguage.js';

const KEY = 'nc_hide_guide_ads_v1';
const TITLES = { zh: '隐私政策 | Negative Converter', en: 'Privacy Policy | Negative Converter', ja: 'プライバシーポリシー | Negative Converter' };

function followAdChoice() {
  const choices = [...document.querySelectorAll('.guide-choice')];
  const sync = (failed = false) => {
    let hide = true, unavailable = false;
    try { hide = localStorage.getItem(KEY) === '1'; } catch { unavailable = true; }
    for (const choice of choices) {
      const box = choice.querySelector('input');
      box.checked = hide;
      box.disabled = unavailable;
      choice.hidden = false;
      choice.querySelector('[role=alert]').hidden = !failed && !unavailable;
    }
  };
  for (const choice of choices) {
    choice.querySelector('input').addEventListener('change', event => {
      try {
        if (event.target.checked) localStorage.setItem(KEY, '1');
        else localStorage.removeItem(KEY);
        sync();
      } catch { sync(true); }
    });
  }
  window.addEventListener('storage', event => { if (event.key === KEY || event.key === null) sync(); });
  window.addEventListener('pageshow', () => sync());
  sync();
}

followLanguage(lang => { document.title = TITLES[lang]; });
// Only the website has ads; an app or a preview has nothing to switch off.
if (location.origin === 'https://negative-converter.tokugai.com' && !window.__TAURI__) followAdChoice();
