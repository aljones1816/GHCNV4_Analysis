#!/usr/bin/env node
// Draws public/share.png, the picture that link previews show when the site is
// shared. It is a one-off: run it again only if the look of the site changes.
//
// Needs Playwright (npm install playwright) and the site served locally:
//   python3 -m http.server 8000 --directory public
//   node scripts/make_share_image.js

const path = require('path');
const { chromium } = require('playwright');

const URL = process.argv[2] || 'http://localhost:8000/';
const OUTPUT = path.join(__dirname, '..', 'public', 'share.png');

// Keep the name, the headline, the main chart and the numbers beside it; hide the rest.
const CARD_STYLE = `
  .views, #theme-toggle, .deck, .ways, #controls, #q-observations > h2, .figure-head, figcaption, .detail,
  .rail-sentence, .rail-note, .rail-rounding, .onward, #q-adjustments, #q-map, #q-coverage, #q-method, .colophon, .skip { display: none !important; }
  .page { padding: 26px 44px 0; max-width: none; }
  .masthead { border: 0; padding: 0; }
  .wordmark { font-size: 24px; }
  .lede { padding: 8px 0 14px; }
  h1 { font-size: 46px; max-width: none; }
  .question { margin: 0; padding: 0; border: 0; }
  .with-rail { grid-template-columns: minmax(0, 1fr) 250px; gap: 0 36px; align-items: start; }
  .figure { margin: 0; }
  .legend { margin-top: 0; font-size: 18px; }
  .legend-group + .legend-group { display: none; }
  .rail { padding-top: 6px; }
`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: 'light', deviceScaleFactor: 1 });
  await page.goto(URL);
  await page.waitForSelector('#figure-series svg path');
  await page.addStyleTag({ content: CARD_STYLE });
  // The chart redraws to its new width on the next frame.
  await page.waitForTimeout(500);
  await page.screenshot({ path: OUTPUT, clip: { x: 0, y: 0, width: 1200, height: 630 } });
  await browser.close();
  console.log(`Wrote ${OUTPUT}`);
})();
