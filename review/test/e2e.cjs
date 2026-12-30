// End-to-end checks of the review tool in a real browser.
//
//   node review/test/e2e.cjs
//
// Copies review/fixtures to a temporary folder, serves it through
// review/serve.mjs, and again as a built folder through a plain static
// server, and drives the tool with Playwright: editing, annotating,
// reloading, exporting, importing, and a page whose text has changed.
// Playwright is expected to be installed already; nothing is downloaded.

const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const REPO = path.resolve(__dirname, '..', '..');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`);
};

// Set REVIEW_SHOTS to a folder to keep screenshots of the run.
const SHOTS = process.env.REVIEW_SHOTS || '';
const shot = (name) => (SHOTS ? path.join(SHOTS, `review-${name}.png`) : undefined);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function startServe(port, site) {
  const child = spawn('node', [path.join(REPO, 'review', 'serve.mjs'), String(port), '--site', site], { stdio: 'ignore' });
  return child;
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
function startStatic(port, root) {
  const server = http.createServer((request, response) => {
    let file = path.join(root, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!file.startsWith(root) || !fs.existsSync(file)) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    response.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

async function open(context, url) {
  const page = await context.newPage();
  page.on('pageerror', (error) => check(`no script error (${error.message})`, false));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/favicon/.test(message.text())) console.log('      console error:', message.text());
  });
  await page.goto(url);
  await ready(page);
  return page;
}

/** Wait until the page in the frame has reported its contents, the lazily mounted figure included. */
async function ready(page, wanted = 'grid-shift-caption') {
  await page.waitForFunction((id) => {
    const tool = window.simpletempReview;
    return tool && tool.session.inventory && (!id || tool.session.inventory.texts[id]);
  }, wanted, { timeout: 15000 });
  await sleep(250);
}

// The page and the shell talk by message, so what one did reaches the other a moment later.
const state = async (page) => {
  await sleep(300);
  return page.evaluate(() => JSON.parse(JSON.stringify(window.simpletempReview.state)));
};
const items = async (page) => (await state(page)).items;
const appears = (page, selector) => page.waitForSelector(selector, { state: 'visible', timeout: 4000 }).then(() => true, () => false);
const mode = async (page, name) => {
  await page.click(`#modes button[data-mode="${name}"]`);
  await sleep(250);
};

async function core(page, label, { site }) {
  const frame = page.frameLocator('#site');

  // Preview leaves the page alone.
  await frame.locator('#tick').click();
  check(`${label}: in Preview the page's own button works`, (await frame.locator('[data-value="presses"]').first().textContent()) === '1');
  check(`${label}: in Preview nothing of the tool shows in the page`, (await frame.locator('.pin, .bar, .mark').count()) === 0);

  // Edit copy: the page's buttons select instead of acting.
  await mode(page, 'edit');
  await frame.locator('#next-step').click();
  check(`${label}: in Edit copy a button does not act`, (await frame.locator('[data-value="step"]').textContent()) === '1');
  check(`${label}: a button label is edited through a text field`, (await frame.locator('.field input').count()) === 1);
  await frame.locator('.field input').fill('Next');
  await frame.locator('.field input').press('Enter');
  check(`${label}: the label changes in the page`, (await frame.locator('#next-step').textContent()) === 'Next');

  // A paragraph with emphasis, a link and a live value.
  const paragraph = frame.locator('[data-id="anomalies-p1"]');
  await paragraph.click({ position: { x: 5, y: 8 } });
  check(`${label}: clicking a paragraph makes it editable`, (await paragraph.getAttribute('contenteditable')) === 'true');
  check(`${label}: the live value is a chip that cannot be typed into`, (await paragraph.locator('[data-value="reading"]').getAttribute('contenteditable')) === 'false');
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('Edited: ');
  await page.keyboard.press('Escape');
  let list = await items(page);
  let edit = list.find((item) => item.target === 'anomalies-p1');
  check(`${label}: the edit is recorded with its original`, Boolean(edit) && edit.type === 'copy-edit' && edit.original.startsWith('An *anomaly* is') && edit.replacement.startsWith('Edited: An *anomaly* is'), JSON.stringify(edit));
  check(`${label}: link and live value are written in the notation`, Boolean(edit) && edit.replacement.includes('[the methods page](methods.html)') && edit.replacement.includes('{{reading}}'), edit && edit.replacement);
  check(`${label}: section and source file are recorded`, Boolean(edit) && edit.section === 'anomalies' && edit.sourceFile.endsWith('index.html') && edit.route === '/');
  const before = await paragraph.locator('[data-value="reading"]').textContent();
  await sleep(900);
  const after = await paragraph.locator('[data-value="reading"]').textContent();
  check(`${label}: the page's script still updates the live value inside the edited text`, before !== after, `${before} -> ${after}`);
  check(`${label}: no contenteditable is left behind`, (await paragraph.getAttribute('contenteditable')) === null);

  // Enter does not make block markup; Shift+Enter is a line break.
  const second = frame.locator('[data-id="interpolation-p2"]');
  await second.click({ position: { x: 5, y: 8 } });
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' More.');
  await page.keyboard.press('Enter');
  check(`${label}: Enter ends the edit without adding a block`, (await second.locator('div, p, br').count()) === 0 && (await second.getAttribute('contenteditable')) === null);

  // An SVG label.
  await frame.locator('[data-id="grid-shift-axis"]').click();
  await frame.locator('.field input').fill('Degrees east');
  await frame.locator('.field input').press('Enter');
  check(`${label}: an SVG label can be edited`, (await frame.locator('[data-id="grid-shift-axis"]').textContent()) === 'Degrees east');

  // Reload: everything comes back.
  await frame.locator('html').evaluate(() => window.scrollTo(0, 420));
  await sleep(400);
  await page.reload();
  await ready(page);
  check(`${label}: the place in the page survives a reload`, Math.abs((await frame.locator('html').evaluate(() => window.scrollY)) - 420) < 5);
  check(`${label}: the edit survives a reload`, (await paragraph.textContent()).startsWith('Edited: An anomaly is'));
  check(`${label}: the lazily mounted figure gets its edit back`, (await frame.locator('[data-id="grid-shift-axis"]').textContent()) === 'Degrees east');
  check(`${label}: the mode survives a reload`, (await page.getAttribute('#modes button[data-mode="edit"]', 'aria-checked')) === 'true');
  check(`${label}: edited elements are marked`, (await frame.locator('.mark').count()) >= 3);

  // Restore one element.
  await frame.locator('#next-step').click();
  await frame.locator('.field input').press('Escape');
  await frame.locator('[data-id="anomaly-next"]').click();
  await frame.locator('.field input').fill('Next step');
  await frame.locator('.field input').press('Enter');
  list = await items(page);
  check(`${label}: typing the original text back removes the edit`, !list.some((item) => item.target === 'anomaly-next'));

  // Structure: move, add, remove.
  await frame.locator('[data-id="anomalies-p2"]').click({ position: { x: 5, y: 8 } });
  await frame.locator('button[title="Move down"]').click();
  let order = await frame.locator('[data-flow="anomalies-body"] > [data-id]').evaluateAll((nodes) => nodes.map((node) => node.dataset.id));
  check(`${label}: a paragraph moves down`, order.join() === 'anomalies-p1,anomalies-p3,anomalies-p2', order.join());
  await frame.locator('[data-id="anomalies-p1"]').click({ position: { x: 5, y: 8 } });
  await frame.locator('button[title="Add a paragraph below"]').click();
  await page.keyboard.type('A new paragraph, written in review.');
  await page.keyboard.press('Escape');
  // A flow without a name of its own is named after its section.
  await frame.locator('[data-id="interpolation-p1"]').click({ position: { x: 5, y: 8 } });
  await frame.locator('button[title="Remove this block"]').click();
  list = await items(page);
  const moved = list.find((item) => item.type === 'block-move');
  const added = list.find((item) => item.type === 'block-add');
  const removed = list.find((item) => item.type === 'block-remove');
  check(`${label}: the move is recorded by its neighbours`, Boolean(moved) && moved.target === 'anomalies-p2' && moved.after === 'text:anomalies-p3' && moved.originalAfter === 'component:anomaly-stations', JSON.stringify(moved));
  check(`${label}: the new paragraph is recorded with its place`, Boolean(added) && added.replacement === 'A new paragraph, written in review.' && added.after === 'text:anomalies-p1' && added.before === 'component:anomaly-stations', JSON.stringify(added));
  check(`${label}: the removal is recorded with the text removed`, Boolean(removed) && removed.target === 'interpolation-p1' && removed.flow === 'interpolation-flow' && removed.original.startsWith('Do we really know'), JSON.stringify(removed));
  check(`${label}: only the block that moved is reported as moved`, list.filter((item) => item.type === 'block-move').length === 1);

  await page.reload();
  await ready(page);
  const flowOrder = () => frame.locator('[data-flow="anomalies-body"] > *').evaluateAll((nodes) => nodes.map((node) => node.dataset.id || node.dataset.component || node.tagName));
  order = await flowOrder();
  check(`${label}: structure survives a reload`, order.slice(0, 2).join() === `anomalies-p1,${added.target}` && order.indexOf('anomalies-p3') < order.indexOf('anomalies-p2'), order.join());
  check(`${label}: the removed paragraph is struck out in Edit copy`, (await frame.locator('[data-id="interpolation-p1"]').getAttribute('data-review-removed')) !== null);
  await mode(page, 'preview');
  check(`${label}: and gone in Preview`, !(await frame.locator('[data-id="interpolation-p1"]').isVisible()));

  // A figure's captions are stacked with one showing. Alt+click works the page's own control, to reach the others.
  await mode(page, 'edit');
  await frame.locator('#next-step').click({ modifiers: ['Alt'] });
  check(`${label}: Alt+click in Edit copy works the page's own control`, (await frame.locator('[data-value="step"]').textContent()) === '2');
  const caption = frame.locator('[data-id="anomaly-step-2"]');
  await caption.click({ position: { x: 5, y: 8 } });
  await page.keyboard.press('Control+Home');
  await page.keyboard.type('Second: ');
  await page.keyboard.press('Escape');
  edit = (await items(page)).find((item) => item.target === 'anomaly-step-2');
  check(`${label}: the caption now showing can be edited`, Boolean(edit) && edit.replacement === 'Second: Each has its own **reference climatology**, month by month.', edit && edit.replacement);
  await frame.locator('#next-step').click({ modifiers: ['Alt'] });
  await frame.locator('#next-step').click({ modifiers: ['Alt'] });
  await frame.locator('#next-step').click({ modifiers: ['Alt'] });
  check(`${label}: the page still switches captions, and the edit is there when it comes round again`,
    (await caption.getAttribute('class')).includes('current') && (await caption.textContent()).startsWith('Second: Each has'));
  await mode(page, 'preview');

  // Annotate at a phone's width.
  await page.click('#viewports button[data-viewport="mobile"]');
  await sleep(400);
  check(`${label}: the page really is phone-width`, (await frame.locator('[data-id="opening-wide-note"]').isVisible()) === false && (await page.textContent('#width')) === '390px');
  await mode(page, 'annotate');
  await frame.locator('[data-component="anomaly-stations-chart"]').click({ position: { x: 100, y: 45 } });
  check(`${label}: clicking a component opens the note composer`, await appears(page, '#composer'));
  const targets = await page.locator('#composer-target option').allTextContents();
  check(`${label}: the composer offers the component and what holds it`, targets.length === 3 && targets[0].includes('Station chart') && targets[1].includes('Three stations') && targets[2].includes('Whole page'), targets.join(' | '));
  await page.fill('#composer-note', 'Make this chart taller on phones.');
  await page.check('#composer input[value="this"]');
  await page.click('#composer button[type="submit"]');
  list = await items(page);
  const note = list.find((item) => item.type === 'annotation');
  check(`${label}: the note is tied to the component, the width and a place in it`, Boolean(note) && note.target === 'anomaly-stations-chart' && note.viewport === 'mobile' && note.viewportWidth === 390
    && note.position.x > 0 && note.position.x < 1 && Math.abs(note.position.y - 0.25) < 0.05 && note.sourceFile === 'public/story/figures/anomaly-stations.js', JSON.stringify(note));
  check(`${label}: a numbered pin is drawn in the page`, (await frame.locator('.pin').count()) === 1 && (await frame.locator('.pin').textContent()) === String(Number(note.id.slice(-3))));
  check(`${label}: in Annotate the page's button does not act`, await (async () => {
    await frame.locator('#tick').click();
    const shown = await appears(page, '#composer');
    await page.click('#composer-cancel');
    return shown && (await frame.locator('[data-value="presses"]').first().textContent()) === '0';
  })());
  // A note on a wider target, for every width.
  await frame.locator('[data-id="opening-title"]').click();
  await appears(page, '#composer');
  await page.fill('#composer-note', 'Shorter headline?');
  await page.click('#composer button[type="submit"]');
  // The pin follows its component when the layout changes.
  const pin = frame.locator('.pin').first();
  const chart = frame.locator('[data-component="anomaly-stations-chart"]');
  const offset = async () => {
    const a = await pin.boundingBox();
    const b = await chart.boundingBox();
    return { x: (a.x + a.width / 2 - b.x) / b.width, y: (a.y + a.height / 2 - b.y) / b.height };
  };
  const narrow = await offset();
  await page.click('#viewports button[data-viewport="desktop"]');
  await sleep(600);
  const wide = await offset();
  check(`${label}: a pin keeps its place in its component across widths`, Math.abs(narrow.x - wide.x) < 0.03 && Math.abs(narrow.y - wide.y) < 0.06, `${JSON.stringify(narrow)} ${JSON.stringify(wide)}`);
  check(`${label}: a note for another width is shown dimmed`, (await pin.getAttribute('class')).includes('elsewhere'));

  // The panel.
  await page.click('#panel-toggle');
  check(`${label}: the panel lists every item`, (await page.locator('#items .item').count()) === (await items(page)).length);
  check(`${label}: a copy edit shows what was added`, (await page.locator('#items .item ins').first().textContent()).includes('Edited:'));
  await page.locator('#items .item', { hasText: 'Shorter headline?' }).getByRole('button', { name: 'Resolve' }).click();
  check(`${label}: resolving moves an item out of Open`, (await page.locator('#items .item', { hasText: 'Shorter headline?' }).count()) === 0);

  // Export.
  await page.click('#export-open');
  const markdown = await page.inputValue('#export-text');
  check(`${label}: the Markdown packet separates copy from design feedback`, markdown.includes('# SimpleTemp editorial revision packet') && markdown.includes('#### Exact copy replacements (apply verbatim)')
    && markdown.includes('#### Design feedback (use judgement)') && markdown.includes('#### Structural changes') && markdown.includes('mobile only (seen at 390px wide)')
    && markdown.includes('## Resolved (no action needed)'), markdown.slice(0, 400));
  await page.click('#export-format button[data-format="json"]');
  const json = await page.inputValue('#export-text');
  const packet = JSON.parse(json);
  check(`${label}: the JSON packet has the schema, the baseline and every item`, packet.schemaVersion === 1 && /^[0-9a-f]{40}$/.test(packet.baselineRevision)
    && packet.feedback.length === (await items(page)).length && packet.feedback.every((item) => /^feedback-\d{3}$/.test(item.id) && item.route && item.target && item.type));
  const exported = packet.feedback.find((item) => item.type === 'annotation' && item.viewport === 'mobile');
  check(`${label}: the exported note keeps viewport and position`, Boolean(exported) && exported.viewportWidth === 390 && typeof exported.position.x === 'number' && exported.section === 'anomalies');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.click('#export-copy');
  await sleep(150);
  check(`${label}: Copy puts the packet on the clipboard`, (await page.evaluate(() => navigator.clipboard.readText())) === json && (await page.textContent('#export-status')) === 'Copied.');
  await page.click('#export-dialog [data-close]');

  // Clear, then import the packet back.
  await page.click('#clear');
  await page.click('#clear-yes');
  await ready(page);
  check(`${label}: clearing restores the page`, (await items(page)).length === 0 && (await paragraph.textContent()).startsWith('An anomaly is'));
  await page.click('#import-open');
  await page.fill('#import-text', json);
  await page.click('#import-run');
  await sleep(500);
  const status = await page.textContent('#import-status');
  list = await items(page);
  check(`${label}: importing brings every item back`, list.length === packet.feedback.length && status.startsWith(`${packet.feedback.length} added`), status);
  await page.click('#import-dialog [data-close]');
  await mode(page, 'edit');
  await sleep(300);
  order = await flowOrder();
  check(`${label}: imported edits and structure are applied to the page`, (await paragraph.textContent()).startsWith('Edited: An anomaly is')
    && order[1] === added.target && order.indexOf('anomalies-p3') < order.indexOf('anomalies-p2')
    && (await frame.locator('[data-id="interpolation-p1"]').getAttribute('data-review-removed')) !== null, order.join());
  check(`${label}: feedback ids are kept through an import`, list.map((item) => item.id).sort().join() === packet.feedback.map((item) => item.id).sort().join());
  await page.click('#import-open');
  await page.fill('#import-text', json);
  await page.click('#import-run');
  await sleep(300);
  check(`${label}: importing the same packet twice adds nothing`, (await items(page)).length === packet.feedback.length, await page.textContent('#import-status'));
  await page.click('#import-dialog [data-close]');

  // Another page, by the site's own link, in Preview.
  await mode(page, 'preview');
  await frame.locator('[data-id="nav-methods"]').click();
  await ready(page, 'methods-p2');
  check(`${label}: the site's own links move between pages and the shell follows`, (await page.getAttribute('#pages button[data-file="methods.html"]', 'aria-current')) === 'page');
  await mode(page, 'edit');
  await frame.locator('[data-id="methods-p2"]').click({ position: { x: 5, y: 8 } });
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Always.');
  await page.keyboard.press('Escape');
  edit = (await items(page)).find((item) => item.target === 'methods-p2');
  check(`${label}: other inline markup is written out as tags`, Boolean(edit) && edit.route === '/methods' && edit.replacement === 'Area is in km<sup>2</sup>, and <span class="data-kind">invented data</span> is labelled. Always.', edit && edit.replacement);
  check(`${label}: and stays in the page as markup`, (await frame.locator('[data-id="methods-p2"] sup').count()) === 1 && (await frame.locator('[data-id="methods-p2"] .data-kind').count()) === 1);

  await page.reload();
  await ready(page, 'methods-p2');
  check(`${label}: the page being reviewed survives a reload`, (await page.getAttribute('#pages button[data-file="methods.html"]', 'aria-current')) === 'page'
    && (await frame.locator('[data-id="methods-p2"]').textContent()).endsWith('Always.'));

  // A change made while a message from the shell is on its way is not undone by that message.
  await frame.locator('[data-id="methods-p1"]').click({ position: { x: 5, y: 8 } });
  await frame.locator('button[title="Add a paragraph below"]').click();
  await page.keyboard.type('Quick.');
  await page.keyboard.press('Escape');
  await frame.locator('[data-id="methods-p2"]').click({ position: { x: 5, y: 8 } });
  await frame.locator('button[title="Remove this block"]').click();
  list = await items(page);
  check(`${label}: a paragraph added and left at once is kept when the next change follows straight away`,
    list.some((item) => item.type === 'block-add' && item.replacement === 'Quick.') && list.some((item) => item.type === 'block-remove' && item.target === 'methods-p2')
    && (await frame.locator('[data-flow="sources-body"] > [data-review-added]').count()) === 1, JSON.stringify(list.filter((item) => item.route === '/methods').map((item) => item.type)));
  check(`${label}: nothing is flagged on a page that has not changed`, list.every((item) => ['ok', 'apply'].includes(item.check)), list.map((item) => item.check).join());

  if (!site) return packet;

  // The page changes underneath the review.
  const file = path.join(site, 'index.html');
  const shipped = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, shipped.replace('An <em>anomaly</em> is the difference', 'An <em>anomaly</em> is the gap'));
  await page.click('#pages button[data-file="index.html"]');
  await ready(page);
  list = await items(page);
  edit = list.find((item) => item.target === 'anomalies-p1');
  check(`${label}: an edit against text that has changed is flagged`, edit.check === 'conflict' && edit.currentText.includes('is the gap'), edit.check);
  check(`${label}: and is not applied`, (await paragraph.textContent()).startsWith('An anomaly is the gap'));
  check(`${label}: the panel says so`, await (async () => {
    if (!(await page.isVisible('#panel'))) await page.click('#panel-toggle');
    await page.click('#filters button[data-filter="all"]');
    return (await page.locator('#items .item', { hasText: 'Not applied' }).count()) === 1;
  })());
  await page.click('#export-open');
  await page.click('#export-format button[data-format="markdown"]');
  check(`${label}: the packet warns about it`, (await page.inputValue('#export-text')).includes('⚠ **Stale.**'));
  await page.click('#export-dialog [data-close]');

  // The edit is implemented in the source.
  fs.writeFileSync(file, shipped.replace('An <em>anomaly</em> is the difference', 'Edited: An <em>anomaly</em> is the difference'));
  await page.click('#reload');
  await ready(page);
  edit = (await items(page)).find((item) => item.target === 'anomalies-p1');
  check(`${label}: an edit the build already shows is recognised`, edit.check === 'implemented', edit.check);

  // The element is gone, and the flow has changed.
  fs.writeFileSync(file, shipped
    .replace(/<p data-id="anomalies-p1">[\s\S]*?<\/p>/, '<p data-id="anomalies-intro">A rewritten opening.</p>')
    .replace('<p data-id="anomalies-p3">Not every place warms at the same rate.</p>', '')
    .replace(/<p data-id="interpolation-p1">[\s\S]*?<\/p>/, ''));
  await page.click('#reload');
  await ready(page);
  list = await items(page);
  const verdict = (type) => list.find((item) => item.type === type).check;
  check(`${label}: an edit whose element is gone is orphaned`, list.find((item) => item.target === 'anomalies-p1').check === 'orphaned');
  check(`${label}: on a changed flow a removal already made is recognised, and an addition and a move are placed again by the neighbours that remain`,
    verdict('block-remove') === 'implemented' && verdict('block-add') === 'rebased' && verdict('block-move') === 'rebased',
    `${verdict('block-remove')} ${verdict('block-add')} ${verdict('block-move')}`);
  await page.click('#archive');
  check(`${label}: finished items can be archived between rounds`, (await state(page)).archived.length >= 2 && (await items(page)).every((item) => item.check !== 'implemented' && item.status !== 'resolved'));
  fs.writeFileSync(file, shipped);
  return packet;
}

async function narrowShell(browser, url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  const page = await open(context, url);
  const frame = page.frameLocator('#site');
  check('phone shell: the frame fills the width and counts as mobile', (await page.evaluate(() => document.getElementById('site').clientWidth)) === 390);
  const sizes = await page.locator('.bar button:visible, .bar select:visible').evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)));
  check('phone shell: controls in the bar are at least 44px tall', sizes.every((size) => size >= 44), sizes.join());
  await page.tap('#modes button[data-mode="annotate"]');
  await frame.locator('[data-component="anomaly-stations-chart"]').tap();
  check('phone shell: tapping a component opens the composer, docked', (await appears(page, '#composer')) && (await page.getAttribute('#composer', 'class')).includes('docked'));
  await page.fill('#composer-note', 'Too cramped.');
  await page.check('#composer input[value="this"]');
  await page.tap('#composer button[type="submit"]');
  const [note] = await items(page);
  check('phone shell: the note is recorded as mobile', note.viewport === 'mobile' && note.viewportWidth === 390);
  await page.tap('#modes button[data-mode="edit"]');
  await frame.locator('[data-id="opening-lede"]').tap();
  await page.keyboard.type('X');
  check('phone shell: the toolbar offers 44px targets', await (async () => {
    await frame.locator('[data-id="anomalies-p2"]').tap();
    const heights = await frame.locator('.bar button').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
    return heights.length >= 3 && heights.every((height) => height >= 44);
  })());
  await page.keyboard.press('Escape');
  await page.tap('#panel-toggle');
  check('phone shell: the panel covers the frame and closes again', await (async () => {
    const box = await page.locator('#panel').boundingBox();
    await page.tap('#panel-close');
    return box.width === 390 && !(await page.isVisible('#panel'));
  })());
  await page.screenshot({ path: shot('phone') });
  await context.close();
}

async function realSite(browser, port) {
  const context = await browser.newContext({ viewport: { width: 1300, height: 850 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.simpletempReview && window.simpletempReview.session.inventory, null, { timeout: 20000 });
  await sleep(1500);
  const frame = page.frameLocator('#site');
  const marked = await frame.locator('[data-id]').count();
  check(`the real site in public/ loads in the shell without script errors (${marked} editable elements found)`, errors.length === 0, errors.join('; '));
  if (!marked) check('a page without review markers says so', await page.isVisible('#hint'));
  await mode(page, 'annotate');
  await frame.locator('body').click({ position: { x: 300, y: 300 } });
  check('the real site: a note can be pinned even where nothing is marked', await appears(page, '#composer'));
  await page.screenshot({ path: shot('real-site') });
  await context.close();
}

(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'review-e2e-'));
  const site = path.join(work, 'site');
  fs.cpSync(path.join(REPO, 'review', 'fixtures'), site, { recursive: true });
  const servers = [startServe(8801, site), startServe(8803, 'public')];
  await sleep(700);
  const browser = await chromium.launch();
  try {
    let context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    let page = await open(context, 'http://localhost:8801/');
    await core(page, 'served', { site });
    await page.screenshot({ path: shot('served') });
    await context.close();

    await narrowShell(browser, 'http://localhost:8801/');

    // The built folder, through a server that knows nothing about the tool.
    const dist = path.join(work, 'dist');
    execFileSync('node', [path.join(REPO, 'review', 'build.mjs'), '--site', site, '--out', dist], { stdio: 'ignore' });
    const html = fs.readFileSync(path.join(dist, 'site', 'index.html'), 'utf8');
    const source = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
    check('built: a page differs from its source by one script tag', html.replace(/<script type="module" src="\.\.\/agent\.js" data-review-agent><\/script>\n/, '') === source);
    check('built: other files are byte-for-byte copies', fs.readFileSync(path.join(dist, 'site', 'fixture.js')).equals(fs.readFileSync(path.join(site, 'fixture.js'))));
    const fixed = await startStatic(8802, dist);
    context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    page = await open(context, 'http://localhost:8802/');
    await core(page, 'built', {});
    await context.close();
    fixed.close();

    // A page of the built site opened on its own is just the site.
    context = await browser.newContext();
    page = await context.newPage();
    const alone = await startStatic(8804, dist);
    await page.goto('http://localhost:8804/site/index.html');
    await sleep(800);
    check('built: a site page opened on its own shows no trace of the tool', (await page.locator('[data-review-ui]').count()) === 0 && (await page.getAttribute('html', 'data-review-mode')) === null);
    alone.close();
    await context.close();

    await realSite(browser, 8803);
  } catch (error) {
    check(`run completed (${error.message.split('\n')[0]})`, false, error.stack);
  } finally {
    await browser.close();
    for (const server of servers) server.kill();
    fs.rmSync(work, { recursive: true, force: true });
  }
  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  process.exit(failed.length ? 1 : 0);
})();
