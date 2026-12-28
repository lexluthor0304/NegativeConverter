// The English converter lives at /. Other languages have a static introduction
// that links to the converter with the matching ?lang= value.
export const homeLanguages = {
  en: 'English', zh: '中文', ja: '日本語', fr: 'Français', de: 'Deutsch', es: 'Español',
  hi: 'हिन्दी', id: 'Bahasa Indonesia', vi: 'Tiếng Việt', th: 'ไทย',
};
export const languageFolders = Object.keys(homeLanguages).filter(code => code !== 'en');
export const homePaths = ['/', ...languageFolders.map(code => `/${code}/`)];
