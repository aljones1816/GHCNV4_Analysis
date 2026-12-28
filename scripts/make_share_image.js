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

// Keep the name, the headline and the main chart; hide the rest.
const CARD_STYLE = `
  .masthead button, .views, .deck, .headline, .controls, .figure-head, figcaption,
  #figure-difference, .detail, #figure-coverage, #figure-map, .method, .colophon { display: none !important; }
  .page { padding: 28px 44px 0; max-width: none; }
  .intro { padding: 14px 0 18px; }
  h1 { font-size: 50px; max-width: none; }
  .figure { border: 0; padding: 0; background: transparent; margin: 0; }
  .legend { margin-top: 0; font-size: 19px; }
  button.legend-item[aria-pressed="false"], button.legend-item::after { display: none; }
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
