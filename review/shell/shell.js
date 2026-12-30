// The review shell: the bar, the frame that holds the site, the feedback
// panel, and the store of feedback. It talks to the agent inside the frame
// (agent.js) with postMessage only, so it works whether or not the frame
// shares its origin.

import {
  CHANNEL, STORAGE_KEY, VIEWPORTS, addItem, archiveFinished, buildMarkdown, buildPacket, checkCopyEdit, classifyViewport,
  feedbackNumber, flowKey, mergePacket, neighbours, normaliseState, parseInline, parseKey, plainText, rebaseFlow, structuralChanges,
  summarise, wordDiff,
} from './core.js';
import { createStorage } from './storage.js';

const $ = (id) => document.getElementById(id);
const config = JSON.parse($('review-config').textContent);
const pages = config.pages;
const frame = $('site');

const element = (tag, properties = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
};

/* ---------- State ---------- */

const storage = createStorage(STORAGE_KEY, { onRemote: adoptRemote, onStatus: paintSaved });
let state = normaliseState(storage.load());
state.ui = { file: pages[0].file, mode: 'preview', viewport: 'desktop', panel: false, filter: 'open', scroll: {}, ...state.ui };
if (!pages.some((page) => page.file === state.ui.file)) state.ui.file = pages[0].file;

// What is known about the page in the frame right now.
const session = {
  file: null,          // the file the agent last said hello from
  inventory: null,
  frameWidth: 0,
  firstSync: true,     // the first page after the shell opens goes back to where the reviewer was
  focusWhenReady: null,
  highlighted: null,
  editingNote: null,
  composer: null,
  changes: 0,          // how many changes the page had made when it last wrote
};

const pageOf = (file) => pages.find((page) => page.file === file) || {
  page: file.replace(/\.html?$/i, ''), file, route: `/${file.replace(/\.html?$/i, '')}`, title: file, sourceFile: `${config.sourceRoot}${file}`,
};

let saveTimer = null;
function save({ repaint = true } = {}) {
  state.updatedAt = new Date().toISOString();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => storage.save(state), 150);
  if (repaint) paintPanel();
}
window.addEventListener('pagehide', () => storage.save(state));

/** A copy kept in the reviewer's Claude account is newer than this browser's: take it. */
function adoptRemote(remote) {
  const incoming = normaliseState(remote);
  if (!incoming.updatedAt || (state.updatedAt && incoming.updatedAt <= state.updatedAt)) return;
  const ui = state.ui;
  state = incoming;
  state.ui = { ...ui };
  recheck();
  sync();
  paintPanel();
}

/* ---------- Talking to the page ---------- */

const send = (type, data = {}) => {
  if (frame.contentWindow) frame.contentWindow.postMessage({ channel: CHANNEL, from: 'shell', type, changes: session.changes, ...data }, '*');
};

const viewportName = () => classifyViewport(session.frameWidth || frame.clientWidth);
const itemsOn = (file) => state.items.filter((item) => item.file === file);

function pinsFor(file) {
  const current = viewportName();
  return itemsOn(file).filter((item) => item.type === 'annotation').map((item) => ({
    itemId: item.id,
    number: feedbackNumber(item.id),
    kind: item.targetKind,
    target: item.target,
    position: item.position,
    resolved: item.status === 'resolved',
    elsewhere: item.viewport !== 'all' && item.viewport !== current,
    note: item.annotation,
  }));
}

function flowsFor(file) {
  if (!session.inventory) return [];
  const out = [];
  for (const id of Object.keys(session.inventory.flows)) {
    const stored = state.flows[flowKey(file, id)];
    if (!stored) continue;
    const mine = itemsOn(file).filter((item) => item.flow === id && ['ok', 'rebased', undefined].includes(item.check));
    out.push({
      flow: id,
      order: stored.order,
      removed: mine.filter((item) => item.type === 'block-remove').map((item) => item.key),
      added: mine.filter((item) => item.type === 'block-add').map((item) => ({
        key: item.key, id: item.target, html: item.replacementHtml ?? parseInline(item.replacement || ''), element: item.element || 'p',
      })),
    });
  }
  return out;
}

/** Send the page everything it should show: called whenever the store or the page changes. */
function sync() {
  if (!session.file) return;
  const message = {
    mode: state.ui.mode,
    edits: itemsOn(session.file)
      .filter((item) => item.type === 'copy-edit' && item.check === 'apply')
      .map((item) => ({ id: item.target, html: item.replacementHtml ?? parseInline(item.replacement) })),
    flows: flowsFor(session.file),
    pins: pinsFor(session.file),
  };
  if (session.firstSync && session.inventory) {
    session.firstSync = false;
    const y = state.ui.scroll[session.file];
    if (typeof y === 'number' && y > 0) message.scrollTo = y;
  }
  send('sync', message);
}

/** Compare every item for the page in the frame with what the page says it holds. */
function recheck() {
  const inventory = session.inventory;
  if (!inventory) return;
  const file = session.file;

  // Flows first: a flow whose shipped order has changed has its changes carried over by id.
  for (const [id, shipped] of Object.entries(inventory.flows)) {
    const key = flowKey(file, id);
    const mine = itemsOn(file).filter((item) => item.type.startsWith('block-') && item.flow === id);
    const stored = state.flows[key];
    if (!mine.length) {
      delete state.flows[key];
      continue;
    }
    if (stored && JSON.stringify(stored.original) === JSON.stringify(shipped.order)) {
      // Verdicts reached when the changes were carried over to this version of the page stand.
      for (const item of mine) item.check = item.check || 'ok';
      continue;
    }
    const changes = mine
      .sort((a, b) => feedbackNumber(a.id) - feedbackNumber(b.id))
      .map((item) => ({ id: item.id, type: item.type, key: item.key || `${item.type === 'block-add' ? 'added' : 'text'}:${item.target}`, after: item.after ?? null, before: item.before ?? null, follows: item.follows }));
    for (const item of mine) item.key = changes.find((change) => change.id === item.id).key;
    const result = rebaseFlow(shipped.order, changes);
    for (const item of mine) item.check = result.verdicts[item.id];
    const placed = mine.filter((item) => item.check === 'rebased');
    const order = result.order.filter((each) => !each.startsWith('added:') || placed.some((item) => item.key === each));
    state.flows[key] = { original: shipped.order, order };
    // Say each change again in terms of this version of the page. One that comes out the same
    // needs no second look; one that had to be placed by a different neighbour does.
    const fresh = structuralChanges({
      original: shipped.order,
      order,
      removed: result.removed,
      added: placed.filter((item) => item.type === 'block-add').map((item) => ({ key: item.key, id: item.target, text: item.replacement, html: item.replacementHtml, element: item.element })),
    });
    for (const item of placed) {
      const now = fresh.find((change) => change.type === item.type && change.key === item.key);
      if (!now) continue;
      const place = (change) => JSON.stringify([change.after ?? null, change.before ?? null, change.follows ?? null]);
      if (item.type === 'block-remove' || place(now) === place(item)) item.check = 'ok';
      else Object.assign(item, { after: now.after, before: now.before, follows: now.follows, ...(now.originalAfter !== undefined ? { originalAfter: now.originalAfter } : {}) });
    }
  }
  const flowsOnPage = new Set(Object.keys(inventory.flows));

  for (const item of itemsOn(file)) {
    if (item.type === 'copy-edit') {
      const now = inventory.texts[item.target];
      item.check = checkCopyEdit(item, now ? now.text : undefined);
      if (item.check === 'conflict') item.currentText = now.text;
      else delete item.currentText;
    } else if (item.type === 'annotation') {
      const found = item.targetKind === 'page' || (item.targetKind === 'text' ? inventory.texts[item.target] : inventory.components[item.target]);
      item.check = found ? 'ok' : 'orphaned';
    } else if (!flowsOnPage.has(item.flow)) {
      item.check = 'orphaned';
    }
  }
}

/* ---------- What the page reports ---------- */

const baseFields = (file) => {
  const page = pageOf(file);
  return { file, page: page.page, route: page.route, baselineRevision: config.revision };
};

function onEdit(message) {
  const file = message.file;
  const existing = state.items.find((item) => item.type === 'copy-edit' && item.file === file && item.target === message.id);
  if (message.reverted) {
    if (existing) state.items = state.items.filter((item) => item !== existing);
    save();
    return;
  }
  if (existing) {
    Object.assign(existing, {
      original: message.original, replacement: message.text, replacementHtml: message.html, check: 'apply', updatedAt: new Date().toISOString(),
    });
    delete existing.currentText;
  } else {
    const item = addItem(state, {
      ...baseFields(file),
      type: 'copy-edit',
      sourceFile: pageOf(file).sourceFile,
      section: message.section,
      target: message.id,
      targetKind: 'text',
      element: message.element,
      original: message.original,
      replacement: message.text,
      replacementHtml: message.html,
      viewport: 'all',
      check: 'apply',
    });
    session.highlighted = item.id;
  }
  save();
}

/** Bring the structural items of one flow into line with the state the page reports for it. */
function reconcileFlow(file, report) {
  const key = flowKey(file, report.flow);
  const changes = structuralChanges(report);
  const mine = state.items.filter((item) => item.file === file && item.flow === report.flow && item.type.startsWith('block-'));
  // Changes that could not be applied to this version of the page are not in the page's
  // report. They are feedback all the same, and stay until the reviewer deals with them.
  const live = mine.filter((item) => ['ok', 'rebased', undefined].includes(item.check));
  const kept = new Set();
  for (const change of changes) {
    let item = mine.find((each) => each.type === change.type && each.key === change.key);
    const fields = { ...change, section: report.section };
    if (change.follows === undefined) fields.follows = undefined;
    if (item) {
      const before = JSON.stringify([item.after, item.before, item.replacement, item.follows]);
      Object.assign(item, fields);
      if (!live.includes(item)) item.check = 'ok';
      if (before !== JSON.stringify([item.after, item.before, item.replacement, item.follows])) item.updatedAt = new Date().toISOString();
    } else {
      item = addItem(state, {
        ...baseFields(file), ...fields, check: 'ok', sourceFile: pageOf(file).sourceFile, flow: report.flow, targetKind: 'block', viewport: 'all',
      });
      session.highlighted = item.id;
    }
    kept.add(item);
  }
  state.items = state.items.filter((item) => !live.includes(item) || kept.has(item));
  if (state.items.some((item) => item.file === file && item.flow === report.flow && item.type.startsWith('block-'))) state.flows[key] = { original: report.original, order: report.order };
  else delete state.flows[key];
}

function onFlowChange(message) {
  reconcileFlow(message.file, message);
  save();
}

/** Undo one structural change from the panel, by working out the flow's state without it. */
function undoStructural(item) {
  const key = flowKey(item.file, item.flow);
  const stored = state.flows[key];
  const applied = (each) => ['ok', 'rebased', undefined].includes(each.check);
  const mine = itemsOn(item.file).filter((each) => each.flow === item.flow && each.type.startsWith('block-') && each !== item && applied(each));
  state.items = state.items.filter((each) => each !== item);
  // A change that was never applied to this version of the page has nothing to undo.
  if (stored && applied(item)) {
    let order = [...stored.order];
    if (item.type === 'block-add') order = order.filter((each) => each !== item.key);
    if (item.type === 'block-move') {
      // Back to just after the block it used to follow, or the nearest earlier one that is still here.
      order = order.filter((each) => each !== item.key);
      let anchor = neighbours(stored.original, item.key).after;
      while (anchor && !order.includes(anchor)) anchor = neighbours(stored.original, anchor).after;
      order.splice(anchor ? order.indexOf(anchor) + 1 : 0, 0, item.key);
    }
    const texts = Object.fromEntries(mine.filter((each) => each.type === 'block-remove').map((each) => [each.key, each.original]));
    reconcileFlow(item.file, {
      flow: item.flow,
      section: item.section,
      original: stored.original,
      order,
      removed: mine.filter((each) => each.type === 'block-remove').map((each) => each.key),
      added: mine.filter((each) => each.type === 'block-add').map((each) => ({
        key: each.key, id: each.target, text: each.replacement, html: each.replacementHtml, element: each.element,
      })),
      texts,
    });
    // Without this flow in the store the page would keep the order it has: say what it should be.
    if (!state.flows[key] && item.file === session.file) {
      send('sync', { mode: state.ui.mode, edits: currentEdits(), flows: [{ flow: item.flow, order, added: [], removed: [] }], pins: pinsFor(session.file) });
    }
  }
}

const currentEdits = () => itemsOn(session.file)
  .filter((item) => item.type === 'copy-edit' && item.check === 'apply')
  .map((item) => ({ id: item.target, html: item.replacementHtml ?? parseInline(item.replacement) }));

window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow) return;
  const message = event.data;
  if (!message || message.channel !== CHANNEL || message.from !== 'agent') return;
  session.changes = message.changes || 0;
  switch (message.type) {
    case 'hello':
      session.file = message.file;
      session.inventory = null;
      session.frameWidth = message.width;
      state.ui.file = message.file;
      closeComposer(false);
      paintBar();
      $('hint').textContent = message.hasContract ? '' : 'This page has no review markers (data-id, data-component), so nothing on it can be edited. Notes can still be pinned to the page as a whole.';
      $('hint').hidden = message.hasContract;
      layoutFrame();
      // A page whose inventory is on its way still wants to be in the right mode at once.
      send('mode', { mode: state.ui.mode });
      save({ repaint: false });
      break;
    case 'inventory':
      session.inventory = message;
      session.frameWidth = message.width;
      if (message.duplicates.length) {
        $('hint').textContent = `This page uses the same data-id more than once (${message.duplicates.join(', ')}). Only the first of each can be edited; the ids need to be made unique in the source.`;
        $('hint').hidden = false;
      }
      recheck();
      sync();
      save();
      if (session.focusWhenReady && session.focusWhenReady.file === session.file) {
        const item = session.focusWhenReady.item;
        session.focusWhenReady = null;
        setTimeout(() => send('focus', { kind: item.targetKind === 'block' ? 'text' : item.targetKind, target: item.target, position: item.position }), 150);
      }
      break;
    case 'edit':
      onEdit(message);
      break;
    case 'flow-change':
      onFlowChange(message);
      break;
    case 'annotate-request':
      openComposer(message);
      break;
    case 'annotate-cancel':
      closeComposer(false);
      break;
    case 'select':
      state.ui.panel = true;
      state.ui.filter = 'all';
      session.highlighted = message.itemId;
      paintBar();
      paintPanel();
      layoutFrame();
      break;
    case 'resync':
      sync();
      break;
    case 'shortcut':
      setMode(message.mode);
      break;
    case 'scrolled':
      state.ui.scroll[message.file] = message.y;
      save({ repaint: false });
      break;
    case 'resized':
      session.frameWidth = message.width;
      paintWidth();
      send('pins', { pins: pinsFor(session.file) });
      break;
    default:
  }
});

/* ---------- The bar ---------- */

function setMode(mode) {
  if (!['preview', 'edit', 'annotate'].includes(mode)) return;
  state.ui.mode = mode;
  closeComposer(false);
  send('mode', { mode });
  paintBar();
  save({ repaint: false });
}

function loadPage(file, hash = '') {
  session.inventory = null;
  frame.src = `${config.siteRoot}${file}${hash}`;
}

function paintBar() {
  $('revision').textContent = `${String(config.revision).slice(0, 7)}${config.dirty ? '+' : ''}`;
  $('revision').title = `Site build under review: ${config.revision}${config.dirty ? ' with uncommitted changes' : ''}${config.builtAt ? `, built ${config.builtAt}` : ''}`;
  for (const button of $('modes').children) {
    const on = button.dataset.mode === state.ui.mode;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
  for (const button of $('viewports').children) {
    const on = button.dataset.viewport === state.ui.viewport;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
  for (const button of $('pages').children) {
    if (button.dataset.file === state.ui.file) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $('page-select').value = state.ui.file;
  document.body.dataset.mode = state.ui.mode;
  $('panel').hidden = !state.ui.panel;
  $('panel-toggle').setAttribute('aria-expanded', String(state.ui.panel));
  document.body.classList.toggle('panel-open', state.ui.panel);
}

function paintWidth() {
  const width = session.frameWidth || Math.round(frame.clientWidth);
  $('width').textContent = width ? `${width}px` : '';
}

/** Size the frame to the chosen width, and scale it down if the window is narrower than that. */
function layoutFrame() {
  const stage = $('stage');
  const wrap = $('frame-wrap');
  const room = { width: stage.clientWidth, height: stage.clientHeight };
  const narrowShell = window.innerWidth < 720;
  document.body.classList.toggle('narrow', narrowShell);
  let width = room.width;
  if (!narrowShell) {
    const preset = VIEWPORTS[state.ui.viewport] || VIEWPORTS.desktop;
    // Desktop fills the room when there is more of it than the preset asks for.
    width = preset.name === 'desktop' ? Math.max(preset.width, Math.min(room.width, 1600)) : preset.width;
  }
  const scale = Math.min(1, room.width / width);
  wrap.style.width = `${Math.round(width * scale)}px`;
  wrap.style.height = `${room.height}px`;
  frame.style.width = `${width}px`;
  frame.style.height = `${Math.round(room.height / scale)}px`;
  frame.style.transform = scale < 1 ? `scale(${scale})` : '';
  wrap.classList.toggle('device', !narrowShell && width < room.width - 2);
  session.scale = scale;
  session.frameWidth = width;
  paintWidth();
}

for (const page of pages) {
  const button = element('button', { type: 'button', textContent: page.title });
  button.dataset.file = page.file;
  button.addEventListener('click', () => loadPage(page.file));
  $('pages').appendChild(button);
  $('page-select').appendChild(element('option', { value: page.file, textContent: page.title }));
}
$('page-select').addEventListener('change', (event) => loadPage(event.target.value));
$('reload').addEventListener('click', () => loadPage(session.file || state.ui.file));
$('modes').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-mode]');
  if (button) setMode(button.dataset.mode);
});
$('viewports').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-viewport]');
  if (!button) return;
  state.ui.viewport = button.dataset.viewport;
  closeComposer(false);
  paintBar();
  layoutFrame();
  save({ repaint: false });
});
// Arrow keys move within a group of choices, as in a set of radio buttons.
for (const id of ['modes', 'viewports', 'filters', 'export-format']) {
  $(id).addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const buttons = [...$(id).querySelectorAll('button')];
    const next = buttons[(buttons.indexOf(document.activeElement) + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
    next.focus();
    next.click();
  });
}
$('panel-toggle').addEventListener('click', () => togglePanel());
$('panel-close').addEventListener('click', () => togglePanel(false));

function togglePanel(open = !state.ui.panel) {
  state.ui.panel = open;
  paintBar();
  paintPanel();
  layoutFrame();
  save({ repaint: false });
}

document.addEventListener('keydown', (event) => {
  if (event.altKey && /^Digit[123]$/.test(event.code)) {
    event.preventDefault();
    setMode(['preview', 'edit', 'annotate'][Number(event.code.slice(5)) - 1]);
  }
  if (event.key === 'Escape' && !$('composer').hidden) closeComposer(true);
});
new ResizeObserver(() => {
  layoutFrame();
  closeComposer(false);
}).observe($('stage'));

/* ---------- The note composer ---------- */

function openComposer(request) {
  const composer = $('composer');
  session.composer = request;
  const select = $('composer-target');
  select.replaceChildren(...request.chain.map((entry, index) => element('option', {
    value: String(index),
    textContent: entry.kind === 'page' ? entry.label : `${entry.kind === 'text' ? 'Text' : 'Component'}: ${entry.label || entry.id}`,
  })));
  select.value = '0';
  $('composer-note').value = '';
  const name = viewportName();
  $('composer-scope-this').textContent = `${VIEWPORTS[name].label} only (${session.frameWidth}px)`;
  composer.querySelector('input[value="all"]').checked = true;
  composer.hidden = false;
  // Beside the click where there is room, and always wholly on screen.
  const bounds = frame.getBoundingClientRect();
  const scale = session.scale || 1;
  const x = bounds.left + request.client.x * scale;
  const y = bounds.top + request.client.y * scale;
  const size = { width: composer.offsetWidth, height: composer.offsetHeight };
  if (window.innerWidth < 720) {
    Object.assign(composer.style, { left: '', top: '' });
    composer.classList.add('docked');
  } else {
    composer.classList.remove('docked');
    const left = x + 18 + size.width <= window.innerWidth - 8 ? x + 18 : Math.max(8, x - 18 - size.width);
    const top = Math.max(8, Math.min(window.innerHeight - size.height - 8, y - 20));
    Object.assign(composer.style, { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` });
  }
  $('composer-note').focus();
}

function closeComposer() {
  if ($('composer').hidden) return;
  $('composer').hidden = true;
  session.composer = null;
  send('annotate-done');
}

$('composer-target').addEventListener('change', (event) => send('annotate-target', { index: Number(event.target.value) }));
$('composer-cancel').addEventListener('click', () => closeComposer(true));
$('composer-note').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) $('composer').requestSubmit();
});
$('composer').addEventListener('submit', (event) => {
  event.preventDefault();
  const request = session.composer;
  const note = $('composer-note').value.trim();
  if (!request || !note) {
    $('composer-note').focus();
    return;
  }
  const entry = request.chain[Number($('composer-target').value)] || request.chain[0];
  const scoped = $('composer').querySelector('input[name="scope"]:checked').value === 'this';
  const file = request.file;
  const item = addItem(state, {
    ...baseFields(file),
    type: 'annotation',
    section: entry.section,
    target: entry.id,
    targetKind: entry.kind,
    targetLabel: entry.label,
    sourceFile: entry.kind === 'component' && entry.source ? entry.source : pageOf(file).sourceFile,
    annotation: note,
    position: entry.position,
    viewport: scoped ? viewportName() : 'all',
    viewportWidth: session.frameWidth,
    check: 'ok',
  });
  session.highlighted = item.id;
  closeComposer(true);
  send('pins', { pins: pinsFor(session.file) });
  save();
});

/* ---------- The feedback panel ---------- */

const TYPE_NAMES = {
  'copy-edit': 'Copy edit', annotation: 'Note', 'block-add': 'New paragraph', 'block-remove': 'Removed block', 'block-move': 'Moved block',
};
const CHECK_NOTES = {
  conflict: ['Not applied', 'The page’s text has changed since this edit was made, so the edit was not applied.'],
  stale: ['Not applied', 'The block this was placed beside is no longer on the page, so it was not applied.'],
  orphaned: ['Target missing', 'The page no longer has this element (or has not drawn it yet).'],
  implemented: ['In this build', 'The page under review already shows this change.'],
  rebased: ['Re-applied', 'The page around this change has been edited since. It was re-applied by id: check it.'],
};

function diffNode(before, after) {
  const holder = element('p', { className: 'diff' });
  for (const run of wordDiff(before, after)) {
    holder.appendChild(element(run.op === 'del' ? 'del' : run.op === 'ins' ? 'ins' : 'span', { textContent: run.text }));
  }
  return holder;
}

function anchorLabel(key) {
  const parsed = parseKey(key);
  if (!parsed) return 'the start';
  const known = session.inventory && parsed.kind === 'text' ? session.inventory.texts[parsed.id] : null;
  const words = known ? plainText(known.text) : '';
  return words ? `“${words.length > 40 ? `${words.slice(0, 38)}…` : words}”` : parsed.id;
}

function itemCard(item, archived) {
  const card = element('article', { className: 'item' });
  card.dataset.item = item.id;
  if (item.status === 'resolved') card.classList.add('is-resolved');
  if (session.highlighted === item.id) card.classList.add('is-highlighted');

  const head = element('header', {}, [
    element('span', { className: `number ${item.type === 'annotation' ? 'pin' : ''}`, textContent: String(feedbackNumber(item.id)) }),
    element('span', { className: 'type', textContent: TYPE_NAMES[item.type] }),
  ]);
  if (item.viewport && item.viewport !== 'all') head.appendChild(element('span', { className: 'chip', textContent: `${item.viewport} only` }));
  if (CHECK_NOTES[item.check]) {
    head.appendChild(element('span', { className: `chip flag ${item.check}`, textContent: CHECK_NOTES[item.check][0], title: CHECK_NOTES[item.check][1] }));
  }
  if (item.baselineRevision && item.baselineRevision !== config.revision && !CHECK_NOTES[item.check]) {
    head.appendChild(element('span', { className: 'chip', textContent: `from ${String(item.baselineRevision).slice(0, 7)}`, title: 'Made on an earlier build of the site' }));
  }
  card.appendChild(head);

  const where = item.type === 'annotation' && item.targetKind !== 'text'
    ? (item.targetLabel || item.target)
    : item.target;
  card.appendChild(element('p', { className: 'where', textContent: where, title: `${item.sourceFile || ''} · ${item.targetKind} ${item.target}` }));

  if (item.type === 'copy-edit') {
    card.appendChild(diffNode(item.original, item.replacement));
    if (item.check === 'conflict') {
      card.appendChild(element('p', { className: 'explain', textContent: 'The page now reads:' }));
      card.appendChild(element('p', { className: 'quote', textContent: item.currentText }));
    }
  } else if (item.type === 'annotation') {
    if (session.editingNote === item.id) {
      const field = element('textarea', { value: item.annotation, rows: 4 });
      field.setAttribute('aria-label', 'Note');
      const done = element('button', { type: 'button', className: 'primary', textContent: 'Save' });
      done.addEventListener('click', () => {
        const text = field.value.trim();
        if (text) {
          item.annotation = text;
          item.updatedAt = new Date().toISOString();
        }
        session.editingNote = null;
        send('pins', { pins: pinsFor(session.file) });
        save();
      });
      card.append(field, element('div', { className: 'actions' }, [done]));
      setTimeout(() => field.focus(), 0);
    } else card.appendChild(element('p', { className: 'quote', textContent: item.annotation }));
  } else if (item.type === 'block-add') {
    card.appendChild(element('p', { className: 'quote', textContent: item.replacement }));
    card.appendChild(element('p', { className: 'explain', textContent: `After ${anchorLabel(item.after)}` }));
  } else if (item.type === 'block-remove') {
    card.appendChild(element('p', { className: 'quote struck', textContent: item.original }));
  } else {
    card.appendChild(element('p', { className: 'explain', textContent: `Now after ${anchorLabel(item.after)}; was after ${anchorLabel(item.originalAfter)}.` }));
  }
  if (CHECK_NOTES[item.check] && item.check !== 'conflict') card.appendChild(element('p', { className: 'explain', textContent: CHECK_NOTES[item.check][1] }));

  if (archived || session.editingNote === item.id) return card;
  const actions = element('div', { className: 'actions' });
  const action = (label, act, className = 'link') => {
    const button = element('button', { type: 'button', className, textContent: label });
    button.addEventListener('click', act);
    actions.appendChild(button);
  };
  action('Go to', () => goTo(item));
  if (item.type === 'annotation') {
    action('Edit', () => {
      session.editingNote = item.id;
      paintPanel();
    });
  }
  action(item.status === 'resolved' ? 'Reopen' : 'Resolve', () => {
    item.status = item.status === 'resolved' ? 'open' : 'resolved';
    item.updatedAt = new Date().toISOString();
    send('pins', { pins: pinsFor(session.file) });
    save();
  });
  action(item.type === 'copy-edit' ? 'Restore original' : item.type === 'annotation' ? 'Delete' : 'Undo', () => {
    if (item.type.startsWith('block-')) undoStructural(item);
    else state.items = state.items.filter((each) => each !== item);
    recheck();
    sync();
    save();
  }, 'link danger');
  card.appendChild(actions);
  return card;
}

function goTo(item) {
  session.highlighted = item.id;
  const kind = item.targetKind === 'block' ? 'text' : item.targetKind;
  if (item.file !== session.file) {
    session.focusWhenReady = { file: item.file, item };
    loadPage(item.file);
  } else send('focus', { kind, target: item.target, position: item.position });
  if (document.body.classList.contains('narrow')) togglePanel(false);
  else paintPanel();
}

function paintPanel() {
  const summary = summarise(state.items);
  $('count').textContent = String(summary.open);
  $('count').classList.toggle('none', summary.open === 0);
  for (const node of $('filters').querySelectorAll('[data-count]')) {
    const count = node.dataset.count === 'archived' ? state.archived.length : summary[node.dataset.count];
    node.textContent = count ? String(count) : '';
  }
  for (const button of $('filters').children) {
    const on = button.dataset.filter === state.ui.filter;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
  if ($('panel').hidden) return;

  const archived = state.ui.filter === 'archived';
  const list = (archived ? state.archived : state.items).filter((item) => (
    state.ui.filter === 'open' ? item.status !== 'resolved' : state.ui.filter === 'resolved' ? item.status === 'resolved' : true
  ));
  const holder = $('items');
  const scroll = holder.scrollTop;
  holder.replaceChildren();
  if (!list.length) {
    const words = {
      open: 'Nothing open. Switch to Edit copy and click a paragraph to rewrite it, or to Annotate and click a chart to pin a note to it.',
      resolved: 'Nothing has been marked resolved.',
      all: 'No feedback yet.',
      archived: 'Nothing archived. “Archive finished” moves resolved items here between rounds.',
    };
    holder.appendChild(element('p', { className: 'empty', textContent: words[state.ui.filter] }));
  }
  const files = [...new Set([...pages.map((page) => page.file), ...list.map((item) => item.file)])];
  for (const file of files) {
    const onPage = list.filter((item) => item.file === file);
    if (!onPage.length) continue;
    holder.appendChild(element('h3', { textContent: pageOf(file).title }));
    for (const section of [...new Set(onPage.map((item) => item.section || ''))]) {
      holder.appendChild(element('h4', { textContent: section || 'Outside any section' }));
      for (const item of onPage.filter((each) => (each.section || '') === section)) holder.appendChild(itemCard(item, archived));
    }
  }
  holder.scrollTop = scroll;
  const lit = holder.querySelector('.is-highlighted');
  if (lit && session.scrollToHighlighted !== session.highlighted) {
    session.scrollToHighlighted = session.highlighted;
    lit.scrollIntoView({ block: 'nearest' });
  }
  paintSaved();
}

function paintSaved() {
  const { local, cloud } = storage.status();
  const words = cloud === 'on' ? 'Saved to your Claude account and in this browser.'
    : local ? `Saved in this browser only${cloud === 'too-large' ? ' (too large for the account copy)' : ''}. Export to keep a copy elsewhere.`
      : 'Not saved: this browser will not store data for this page.';
  $('saved').textContent = words;
  const notice = $('notice');
  notice.hidden = local || cloud === 'on';
  notice.textContent = 'Storage is unavailable here, so feedback will be lost when this page closes. Export it before you leave.';
}

$('filters').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-filter]');
  if (!button) return;
  state.ui.filter = button.dataset.filter;
  save();
});
$('archive').addEventListener('click', () => {
  const moved = archiveFinished(state);
  $('saved').textContent = moved ? `${moved} item${moved === 1 ? '' : 's'} archived.` : 'Nothing to archive: no item is resolved or already in this build.';
  recheck();
  sync();
  save({ repaint: false });
  const words = $('saved').textContent;
  paintPanel();
  $('saved').textContent = words;
});
$('clear').addEventListener('click', () => {
  $('clear-confirm').hidden = false;
});
$('clear-no').addEventListener('click', () => {
  $('clear-confirm').hidden = true;
});
$('clear-yes').addEventListener('click', () => {
  $('clear-confirm').hidden = true;
  const ui = state.ui;
  state = normaliseState(null);
  state.ui = ui;
  save();
  loadPage(session.file || state.ui.file);
});

/* ---------- Export and import ---------- */

let exportFormat = 'markdown';

function paintExport() {
  recheck();
  const packet = buildPacket(state, config);
  $('export-text').value = exportFormat === 'markdown' ? buildMarkdown(packet) : `${JSON.stringify(packet, null, 2)}\n`;
  for (const button of $('export-format').children) {
    const on = button.dataset.format === exportFormat;
    button.setAttribute('aria-checked', String(on));
    button.tabIndex = on ? 0 : -1;
  }
  const summary = { ...summarise(state.items.filter((item) => item.status !== 'resolved')), resolved: packet.summary.resolved };
  $('export-summary').textContent = `${summary.open} open item${summary.open === 1 ? '' : 's'}: ${summary.copyEdits} copy edit${summary.copyEdits === 1 ? '' : 's'}, `
    + `${summary.structural} structural, ${summary.annotations} note${summary.annotations === 1 ? '' : 's'}${summary.resolved ? `; ${summary.resolved} more resolved` : ''}. `
    + `Baseline ${String(config.revision).slice(0, 12)}${config.dirty ? ' with uncommitted changes' : ''}. `
    + 'Give the Markdown packet to Claude; keep the JSON to import into a later round.';
  $('export-status').textContent = '';
}

$('export-open').addEventListener('click', () => {
  paintExport();
  $('export-dialog').showModal();
  $('export-text').scrollTop = 0;
});
$('export-format').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-format]');
  if (!button) return;
  exportFormat = button.dataset.format;
  paintExport();
});
$('export-copy').addEventListener('click', async () => {
  const field = $('export-text');
  let copied = false;
  try {
    await navigator.clipboard.writeText(field.value);
    copied = true;
  } catch (error) {
    // Clipboard access can be refused; selecting the text lets the reviewer copy it by hand.
    field.focus();
    field.select();
    try {
      copied = document.execCommand('copy');
    } catch (inner) {
      copied = false;
    }
  }
  $('export-status').textContent = copied ? 'Copied.' : 'Could not reach the clipboard. The text is selected: copy it with Ctrl or ⌘ and C.';
});
$('export-download').addEventListener('click', async () => {
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `simpletemp-review-${stamp}-${String(config.revision).slice(0, 7)}.${exportFormat === 'markdown' ? 'md' : 'json'}`;
  const done = await storage.download(name, $('export-text').value, exportFormat === 'markdown' ? 'text/markdown' : 'application/json');
  $('export-status').textContent = done ? `Offered as ${name}.` : 'The file could not be saved here. Use Copy instead.';
});
storage.canDownload().then((can) => {
  $('export-download').hidden = !can;
});

$('import-open').addEventListener('click', () => {
  $('import-status').textContent = '';
  $('import-dialog').showModal();
});
$('import-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (file) $('import-text').value = await file.text();
  event.target.value = '';
});
$('import-run').addEventListener('click', () => {
  const status = $('import-status');
  let packet;
  try {
    packet = JSON.parse($('import-text').value);
  } catch (error) {
    status.textContent = 'That is not JSON. Paste the JSON export, not the Markdown packet.';
    return;
  }
  try {
    const report = mergePacket(state, packet);
    for (const item of state.items) {
      if (!item.file) item.file = (pages.find((page) => page.route === item.route) || { file: `${String(item.route).replace(/^\//, '') || 'index'}.html` }).file;
      if (item.type.startsWith('block-') && !item.key) item.key = `${item.type === 'block-add' ? 'added' : 'text'}:${item.target}`;
    }
    // Imported structural changes are placed afresh on the page as it is now.
    for (const key of Object.keys(state.flows)) {
      const [file, flow] = key.split('::');
      if (state.items.some((item) => item.imported && item.file === file && item.flow === flow && item.type.startsWith('block-'))) delete state.flows[key];
    }
    for (const item of state.items) delete item.imported;
    recheck();
    sync();
    save();
    const other = packet.baselineRevision && packet.baselineRevision !== config.revision
      ? ` The packet was made on build ${String(packet.baselineRevision).slice(0, 7)}; this is ${String(config.revision).slice(0, 7)}. Items whose text has changed are flagged and were not applied.` : '';
    status.textContent = `${report.added} added, ${report.updated} updated, ${report.unchanged} already here`
      + `${report.renumbered.length ? `, ${report.renumbered.length} renumbered` : ''}${report.rejected ? `, ${report.rejected} unreadable` : ''}.${other}`;
    $('import-text').value = '';
  } catch (error) {
    status.textContent = error.message;
  }
});
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

/* ---------- Start ---------- */

paintBar();
paintPanel();
layoutFrame();
loadPage(state.ui.file);
storage.connect();
// For tests and for the curious: the state as the shell holds it.
window.simpletempReview = { get state() { return state; }, get session() { return session; }, config };
