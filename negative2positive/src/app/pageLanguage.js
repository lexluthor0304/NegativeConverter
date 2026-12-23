// The download and privacy pages hold all three languages. Which one shows is asked for in the
// address (?lang=, the way the app and the guides link here), else it is the browser's.
export const PAGE_LANGUAGES = ['zh', 'en', 'ja'];

export function readerLanguage(search, browser) {
  const asked = new URLSearchParams(search).get('lang');
  if (PAGE_LANGUAGES.includes(asked)) return asked;
  return PAGE_LANGUAGES.find(lang => String(browser || '').toLowerCase().startsWith(lang)) ?? 'en';
}

/** Shows the page in the reader's language and again whenever another one is pressed. */
export function followLanguage(show) {
  const buttons = [...document.querySelectorAll('.languages [data-lang]')];
  const choose = lang => {
    document.documentElement.lang = lang;
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
    // The converter opens in the language the reader has here.
    for (const link of document.querySelectorAll('a[data-keeps-language]')) link.search = `lang=${lang}`;
    const query = new URLSearchParams(location.search);
    query.set('lang', lang);
    history.replaceState(history.state, '', `${location.pathname}?${query}${location.hash}`);
    show(lang);
  };
  for (const button of buttons) button.addEventListener('click', () => choose(button.dataset.lang));
  choose(readerLanguage(location.search, navigator.language));
}
