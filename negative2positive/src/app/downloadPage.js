// download.html in the reader's language, with the files of the latest release and the one for
// the reader's own system at the top. The links in the page lead to GitHub until the manifest
// of the release is there, so every one of them works without it.
import { normalizeBaseUrl, releaseManifestBases, releaseManifestUrl } from './downloadCandidates.js';
import { downloadLocales } from './locales/download.js';
import { followLanguage } from './pageLanguage.js';

// Without a country, so that Apple sends each reader to their own store.
const STORE = 'https://apps.apple.com/app/id6797694070';
const RELEASES = 'https://github.com/lexluthor0304/NegativeConverter/releases/latest';

// The page itself carries the English picture.
const SCREENS = {
  zh: new URL('../assets/light-table/app-zh.webp', import.meta.url).href,
  ja: new URL('../assets/light-table/app-ja.webp', import.meta.url).href,
};

export const TEXT = {
  ...downloadLocales,
  en: {
    documentTitle: 'Download Negative Converter Desktop App - Mac App Store, Windows, Linux',
    title: 'Download Negative Converter',
    lead: 'The same converter as a program of its own, for computers, iPhone and iPad. It works without an internet connection, your photos stay on your device, and it is free.',
    screen: 'Negative Converter with a roll of twelve photos open',
    guide: 'Guide', home: 'Open the converter', privacy: 'Privacy', about: 'About',
    getMac: 'Get it on the Mac App Store', getIphone: 'Get it in the App Store', getWindows: 'Download for Windows', getLinux: 'Download for Linux', getAndroid: 'Open it in the browser',
    noteMac: 'For macOS 10.15 or later', noteIphone: 'For iOS and iPadOS 17 or later', noteWindows: 'Installer, 64-bit', noteLinux: 'AppImage, 64-bit', noteAndroid: 'There is no Android app. The website does the same.',
    iphone: 'iPhone and iPad',
    store: 'Mac App Store', appStore: 'App Store', storeSuits: 'Every Mac, with Apple silicon or an Intel processor. It is kept up to date for you.', appStoreSuits: 'iOS and iPadOS 17 or later. The live view shows the photo while you frame the negative.',
    dmg: 'DMG disk image', dmgSuits: 'Macs with Apple silicon. Apple has not checked this file, so macOS blocks it at first: open System Settings, then Privacy & Security, and choose Open Anyway.',
    exe: 'EXE installer', exeSuits: 'Most people', msi: 'MSI package', msiSuits: 'Computers that an administrator looks after',
    appimage: 'AppImage', appimageSuits: 'Most distributions. Make the file executable and start it, without sudo.', deb: 'DEB package', debSuits: 'Debian, Ubuntu and their relatives', rpm: 'RPM package', rpmSuits: 'Fedora, openSUSE and their relatives',
    legacy: 'AppImage for older systems', legacySuits: 'When the other AppImage reports a GLIBC error, or its window stays empty',
    releases: 'All files on GitHub', loading: 'Looking for the latest version…', failed: 'The list of files could not be loaded. The files are on GitHub as well.',
    version: 'Version {version}. The files you download here update themselves when a new version appears.',
    versionTitle: 'Version', check: 'Check a downloaded file', checkText: 'Its SHA-256 must be the one shown here.',
  },
  zh: {
    documentTitle: '下载 Negative Converter 桌面版与手机版',
    title: '下载 Negative Converter',
    lead: '同一个转换器，做成独立的程序，电脑、iPhone 和 iPad 都能用。不联网也能工作，照片留在你的设备上，完全免费。',
    screen: 'Negative Converter 打开了一卷十二张照片',
    guide: '英文指南', home: '打开转换器', privacy: '隐私政策', about: '关于（英文）',
    getMac: '在 Mac App Store 下载', getIphone: '在 App Store 下载', getWindows: '下载 Windows 版', getLinux: '下载 Linux 版', getAndroid: '在浏览器里打开',
    noteMac: '需要 macOS 10.15 或更新版本', noteIphone: '需要 iOS / iPadOS 17 或更新版本', noteWindows: '安装程序，64 位', noteLinux: 'AppImage，64 位', noteAndroid: '没有安卓版，网页版功能相同。',
    iphone: 'iPhone 和 iPad',
    store: 'Mac App Store', appStore: 'App Store', storeSuits: '所有 Mac，Apple 芯片和 Intel 处理器都可以。系统会自动更新。', appStoreSuits: 'iOS / iPadOS 17 或更新版本。对准底片时，画面直接显示转换后的照片。',
    dmg: 'DMG 磁盘映像', dmgSuits: 'Apple 芯片的 Mac。这个文件没有经过 Apple 公证，第一次打开会被拦下：到“系统设置”的“隐私与安全性”里选“仍要打开”。',
    exe: 'EXE 安装程序', exeSuits: '大多数人', msi: 'MSI 安装包', msiSuits: '由管理员统一管理的电脑',
    appimage: 'AppImage', appimageSuits: '大多数发行版。给文件加上可执行权限后直接运行，不要用 sudo。', deb: 'DEB 包', debSuits: 'Debian、Ubuntu 及其衍生版', rpm: 'RPM 包', rpmSuits: 'Fedora、openSUSE 及其衍生版',
    legacy: '旧系统用的 AppImage', legacySuits: '另一个 AppImage 报 GLIBC 错误，或者窗口一片空白时',
    releases: 'GitHub 上的全部文件', loading: '正在查找最新版本…', failed: '文件列表没有加载出来，可以改从 GitHub 下载。',
    version: '当前版本 {version}。从这里下载的程序会在有新版本时自己更新。',
    versionTitle: '版本', check: '校验下载的文件', checkText: '它的 SHA-256 应与这里的数值一致。',
  },
  ja: {
    documentTitle: 'Negative Converter のダウンロード（パソコン、iPhone、iPad）',
    title: 'Negative Converter をダウンロード',
    lead: '同じ変換ツールを独立したアプリにしました。パソコン、iPhone、iPad で使えます。インターネットにつながなくても動き、写真は端末の中に残ります。無料です。',
    screen: '十二枚のフィルムを開いた Negative Converter',
    guide: 'ガイド（英語）', home: '変換ツールを開く', privacy: 'プライバシー', about: 'このツールについて（英語）',
    getMac: 'Mac App Store で入手', getIphone: 'App Store で入手', getWindows: 'Windows 版をダウンロード', getLinux: 'Linux 版をダウンロード', getAndroid: 'ブラウザーで開く',
    noteMac: 'macOS 10.15 以降', noteIphone: 'iOS / iPadOS 17 以降', noteWindows: 'インストーラー、64bit', noteLinux: 'AppImage、64bit', noteAndroid: 'Android 版はありません。Web 版で同じことができます。',
    iphone: 'iPhone と iPad',
    store: 'Mac App Store', appStore: 'App Store', storeSuits: 'すべての Mac（Apple シリコンと Intel）。更新は自動で行われます。', appStoreSuits: 'iOS / iPadOS 17 以降。ネガに向けると、変換後の写真を見ながら撮影できます。',
    dmg: 'DMG ディスクイメージ', dmgSuits: 'Apple シリコンの Mac。Apple の公証を受けていないため、最初は起動が止められます。「システム設定」の「プライバシーとセキュリティ」で「このまま開く」を選んでください。',
    exe: 'EXE インストーラー', exeSuits: 'ほとんどの方', msi: 'MSI パッケージ', msiSuits: '管理者がまとめて管理するパソコン',
    appimage: 'AppImage', appimageSuits: 'ほとんどのディストリビューション。実行権限を付けて、sudo を使わずに起動します。', deb: 'DEB パッケージ', debSuits: 'Debian、Ubuntu とその派生版', rpm: 'RPM パッケージ', rpmSuits: 'Fedora、openSUSE とその派生版',
    legacy: '古い環境向けの AppImage', legacySuits: 'もう一方の AppImage で GLIBC エラーが出るとき、またはウィンドウが空白のままのとき',
    releases: 'GitHub にあるすべてのファイル', loading: '最新バージョンを確認しています…', failed: 'ファイルの一覧を読み込めませんでした。GitHub からもダウンロードできます。',
    version: '最新バージョンは {version} です。ここからダウンロードしたアプリは、新しいバージョンが出ると自分で更新します。',
    versionTitle: 'バージョン', check: 'ダウンロードしたファイルを確認', checkText: 'SHA-256 が、ここの値と一致することを確かめてください。',
  },
};

const KINDS = {
  macos: ['dmg'],
  windows: ['exe', 'msi'],
  linux: ['appimage', 'deb', 'rpm', 'legacy'],
};

/** The system the page is read on: macos, windows, linux, iphone or android. */
export function readerSystem({ userAgent = '', maxTouchPoints = 0 } = {}) {
  if (/iPhone|iPad|iPod/.test(userAgent)) return 'iphone';
  if (/Android/.test(userAgent)) return 'android';
  // An iPad asks for desktop sites as a Mac; no Mac has a touch screen.
  if (/Macintosh/.test(userAgent)) return maxTouchPoints > 1 ? 'iphone' : 'macos';
  return /Windows/.test(userAgent) ? 'windows' : /Linux|X11/.test(userAgent) ? 'linux' : 'macos';
}

/** The files of a manifest by system and kind, `legacy` being the AppImage for old systems. */
export function filesBySystem(manifest) {
  const files = Array.isArray(manifest?.files) ? manifest.files : [];
  if (typeof manifest?.tag !== 'string' || !manifest.tag || !files.length) throw new Error('Invalid latest.json');
  const found = { macos: {}, windows: {}, linux: {} };
  for (const file of files) {
    const kind = String(file.variant).toLowerCase() === 'legacy' ? 'legacy' : String(file.type).toLowerCase();
    if (KINDS[file.os]?.includes(kind)) found[file.os][kind] ??= file;
  }
  return found;
}

export const megabytes = bytes => (Number(bytes) > 0 ? `${Math.round(Number(bytes) / 1e6)} MB` : '');
const fileUrl = (base, file) => encodeURI(`${normalizeBaseUrl(base)}/${String(file.key).replace(/^\/+/, '')}`);

async function latestRelease() {
  let failure = null;
  for (const base of releaseManifestBases(window.location.href)) {
    try {
      const answer = await fetch(releaseManifestUrl(base), { cache: 'no-store' });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const manifest = await answer.json();
      return { base, version: manifest.version || manifest.tag, files: filesBySystem(manifest) };
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

function element(name, text) {
  const node = document.createElement(name);
  node.textContent = text;
  return node;
}

function show(lang, release, failed) {
  const say = (key, values = {}) => TEXT[lang][key].replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');
  document.title = say('documentTitle');
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = say(node.dataset.text);
  const screen = document.querySelector('.screen img');
  screen.alt = say('screen');
  screen.dataset.en ??= screen.src;
  screen.src = SCREENS[lang] ?? screen.dataset.en;

  if (release) {
    for (const row of document.querySelectorAll('[data-file]')) {
      const file = Object.values(release.files).map(files => files[row.dataset.file]).find(Boolean);
      row.hidden = !file;
      if (!file) continue;
      row.querySelector('a').href = fileUrl(release.base, file);
      row.querySelector('.size').textContent = megabytes(file.bytes);
    }
  }

  const system = readerSystem(navigator);
  const best = release?.files[system]?.[{ windows: 'exe', linux: 'appimage' }[system]];
  const suggestion = document.getElementById('suggestion');
  const key = { macos: 'Mac', iphone: 'Iphone', windows: 'Windows', linux: 'Linux', android: 'Android' }[system];
  suggestion.textContent = say(`get${key}`);
  suggestion.href = { macos: STORE, iphone: STORE, android: `/?lang=${lang}` }[system] ?? (best ? fileUrl(release.base, best) : RELEASES);
  document.getElementById('suggestionNote').textContent = say(`note${key}`) + (best ? ` (${megabytes(best.bytes)})` : '');

  document.getElementById('release').textContent = release ? say('version', { version: release.version }) : say(failed ? 'failed' : 'loading');
  const sums = document.getElementById('sums');
  sums.hidden = !release;
  if (release) {
    const list = Object.values(release.files).flatMap(group => Object.values(group));
    sums.querySelector('dl').replaceChildren(...list.flatMap(file => [element('dt', file.name), element('dd', file.sha256)]));
  }
}

if (typeof document !== 'undefined') {
  let release = null, failed = false, lang = 'en';
  followLanguage(chosen => show(lang = chosen, release, failed), Object.keys(TEXT));
  latestRelease().then(found => { release = found; }, () => { failed = true; }).then(() => show(lang, release, failed));
}
