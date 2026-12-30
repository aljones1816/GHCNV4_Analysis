#!/usr/bin/env node
// Draws public/share.png, the picture that link previews show when the site is
// shared: the story's question over the record it ends with. It is a one-off:
// run it again only if the look of the site changes.
//
// Needs Playwright (npm install playwright) and the site served locally:
//   python3 -m http.server 8000 --directory public
//   node scripts/make_share_image.js

const path = require('path');
const { chromium } = require('playwright');

const URL = process.argv[2] || 'http://localhost:8000/';
const OUTPUT = path.join(__dirname, '..', 'public', 'share.png');

const CARD = `
  <div id="share-card" style="position:fixed;inset:0;z-index:99;background:var(--page);padding:54px 64px;display:flex;flex-direction:column;">
    <div style="font-family:var(--sans);font-weight:750;font-size:26px;letter-spacing:-0.01em;">SimpleTemp</div>
    <div style="font-family:var(--serif);font-weight:560;font-size:74px;line-height:1.02;letter-spacing:-0.028em;margin-top:34px;max-width:900px;">
      How do you take the temperature of a planet?
    </div>
    <svg id="share-line" viewBox="0 0 1072 250" style="margin-top:auto;width:1072px;height:250px;overflow:visible"></svg>
    <div style="font-family:var(--sans);font-size:19px;color:var(--ink-secondary);margin-top:14px;display:flex;justify-content:space-between;">
      <span id="share-from"></span><span>Global land and ocean temperature, yearly, from the observations</span><span id="share-to"></span>
    </div>
  </div>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: 'light', deviceScaleFactor: 1 });
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(async (card) => {
    document.body.insertAdjacentHTML('beforeend', card);
    const data = await (await fetch('data/temperature.json')).json();
    const monthly = data.monthly.combined.adjusted;
    const years = [];
    for (let year = data.first_year; year <= data.last_complete_year; year++) {
      const months = monthly.slice((year - data.first_year) * 12, (year - data.first_year + 1) * 12);
      years.push(months.reduce((sum, value) => sum + value, 0) / 12);
    }
    const low = Math.min(...years);
    const high = Math.max(...years);
    const points = years.map((value, i) => `${(i / (years.length - 1)) * 1072},${246 - ((value - low) / (high - low)) * 242}`);
    const style = getComputedStyle(document.documentElement);
    document.getElementById('share-line').innerHTML = `<polyline points="${points.join(' ')}" fill="none" `
      + `stroke="${style.getPropertyValue('--series-adjusted').trim()}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round" />`;
    document.getElementById('share-from').textContent = data.first_year;
    document.getElementById('share-to').textContent = data.last_complete_year;
    await document.fonts.ready;
  }, CARD);
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUTPUT, clip: { x: 0, y: 0, width: 1200, height: 630 } });
  await browser.close();
  console.log(`Wrote ${OUTPUT}`);
})();
