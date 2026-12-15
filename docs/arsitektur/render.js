// Membuat arsitektur.png dari arsitektur.html (butuh Playwright).
//   node docs/arsitektur/render.js
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const html = path.join(__dirname, 'arsitektur.html');
  const out = path.join(__dirname, 'arsitektur.png');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1700, height: 1200 }, deviceScaleFactor: 2 });
  await page.goto('file://' + html);
  await page.locator('#diagram').screenshot({ path: out });
  await browser.close();
  console.log('Diagram arsitektur dibuat: ' + out);
})();
