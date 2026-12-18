// Optional cross-engine checks use Playwright's browser builds. Without an
// override, use the same installed Chrome as the rest of the Studio smokes.
import { chromium, firefox, webkit } from 'playwright-core';

export async function launchStudioBrowser() {
  const engine = process.env.NC_TEST_BROWSER || 'chrome';
  let browser;
  if (engine === 'chrome') {
    browser = await chromium.launch(process.env.CHROME_BIN
      ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' });
  } else if (engine === 'firefox') {
    browser = await firefox.launch({ executablePath: process.env.NC_TEST_FIREFOX_BIN });
  } else if (engine === 'webkit') {
    browser = await webkit.launch();
  } else {
    throw new Error('Expected NC_TEST_BROWSER to be chrome, webkit or firefox');
  }
  console.log('Testing Studio in', engine, browser.version());
  return browser;
}
