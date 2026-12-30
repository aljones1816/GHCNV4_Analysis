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

// Keep the name, the headline and the map of Simple World; hide the rest.
const CARD_STYLE = `
  .skip, .topbar nav, .chapter-nav, .hero .start, .hero .slider-row, .hero .figure-caption, .opening-tail,
  main section:not(.hero), .interlude, .section-end, .earth-final, .footer { display: none !important; }
  .hero { border: 0 !important; }
  .topbar { height: 78px; }
  .hero { padding: 34px 0 0; }
  .hero h1 { font-size: 62px; }
  .hero .lede { font-size: 20px; }
  .hero-layout { gap: 48px; align-items: center; }
`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true');
  await page.addStyleTag({ content: CARD_STYLE });
  // Show the network once it has spread, so the map reads as a set of stations at a glance.
  await page.evaluate(() => {
    const year = document.getElementById('world-year');
    year.value = '1966';
    year.dispatchEvent(new Event('input'));
    window.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: OUTPUT, clip: { x: 0, y: 0, width: 1200, height: 630 } });
  await browser.close();
  console.log(`Wrote ${OUTPUT}`);
})();
