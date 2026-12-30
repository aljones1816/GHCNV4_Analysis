// The private review tool. It loads the real pages of the site in a frame and works through the hooks
// those pages already expose: the copy registry (public/js/content.js) for text, data-target for
// components, and each canvas's datumAt for what lies under a click. Changes exist only in the previewed
// page's memory and in this browser's storage, until the reviewer exports them.

import { SCHEMA_VERSION, markdown, merge, newId, packet, reconcile, validate } from './packet.js';

const STORE = 'simpletemp.review.v1';
const CONTENT_FILES = ['site', 'story', 'explore', 'methods'];
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };
const HINTS = {
  preview: 'Preview: the site behaves as published. Choose Edit copy or Annotate to leave feedback.',
  edit: 'Click any text in the page to rewrite it. Text with nowhere to click, such as chart labels and descriptions for screen readers, can be found by searching below.',
  annotate: 'Click a figure or a passage to pin a comment to it. The pin is stored relative to the thing you clicked, not to the page.',
};
const TARGET_GONE = 'Target not found on this page. It may have been renamed or removed, so the comment is not attached to anything.';

const $ = (id) => document.getElementById(id);
const frame = $('rv-frame');
const state = {
  mode: 'preview', viewport: 'actual', items: [], selected: null, editingKey: null,
  baseline: { revision: 'unknown' }, registry: new Map(), notices: [], pendingSelect: null,
};

// ---------------------------------------------------------------- small helpers

function make(tag, properties = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(properties)) {
    if (name === 'class') element.className = value;
    else if (name === 'text') element.textContent = value;
    else if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (value !== undefined && value !== null) element.setAttribute(name, value);
  }
  element.append(...children.filter((child) => child !== null && child !== undefined));
  return element;
}

function inside() {
  try {
    const page = frame.contentDocument;
    return page && page.body && frame.contentWindow.location.origin === location.origin ? page : null;
  } catch {
    return null;
  }
}
const hooks = () => (inside() ? frame.contentWindow.SimpleTemp?.review ?? null : null);
const route = () => inside()?.body.dataset.route ?? '/';
const originalOf = (key) => state.registry.get(key)?.original;
const byId = (id) => state.items.find((item) => item.id === id) ?? null;
const clamp = (value) => Math.round(Math.min(1, Math.max(0, value)) * 10000) / 10000;

function save() {
  localStorage.setItem(STORE, JSON.stringify({
    schemaVersion: SCHEMA_VERSION, baselineRevision: state.baseline.revision, modelVersion: state.baseline.modelVersion,
    savedAt: new Date().toISOString(), items: state.items,
  }));
}

function viewportNow(everyWidth) {
  const view = frame.contentWindow;
  // The width the page is laid out at, which leaves out a scrollbar that takes up room.
  return { mode: everyWidth ? 'all' : state.viewport, width: view.document.documentElement.clientWidth, height: Math.round(view.innerHeight) };
}

function targetId(element) {
  if (element.dataset.target) return element.dataset.target;
  if (element.dataset.copy) return `content:${element.dataset.copy}`;
  return `section:${element.id}`;
}

function findTarget(page, id) {
  if (id.startsWith('content:')) return page.querySelector(`[data-copy="${CSS.escape(id.slice(8))}"]`);
  if (id.startsWith('section:')) return page.getElementById(id.slice(8));
  return page.querySelector(`[data-target="${CSS.escape(id)}"]`);
}

const copyNode = (page, key) => page.querySelector(`[data-copy="${CSS.escape(key)}"]`);
const sectionOf = (element) => element?.closest('section[id]')?.id ?? element?.closest('main[id]')?.id ?? 'page';

/** Drop comments that were started and left empty. */
function prune(except) {
  const before = state.items.length;
  state.items = state.items.filter((item) => item.id === except || item.type !== 'annotation' || item.comment.trim() !== '');
  if (state.items.length !== before) save();
}

// ---------------------------------------------------------------- the page in the frame

const FRAME_STYLE = `
html[data-rv-mode="edit"] [data-copy]{cursor:text}
html[data-rv-mode="edit"] [data-copy]:hover{outline:1px dashed #477caa;outline-offset:4px}
html[data-rv-mode="annotate"] body, html[data-rv-mode="annotate"] body *{cursor:crosshair!important}
html[data-rv-mode="annotate"] [data-target]:hover:not(:has([data-target]:hover)){outline:1px dashed #a8502d;outline-offset:4px}
html:not([data-rv-mode="preview"]) [data-rv-selected]{outline:2px solid #477caa!important;outline-offset:6px}
[data-rv-removed]{display:none!important}
html[data-rv-mode="edit"] [data-rv-removed]{display:revert!important;opacity:.45;text-decoration:line-through}
html[data-rv-mode="edit"] [data-rv-insert]{outline:1px dashed #477caa;outline-offset:4px}
/* Text that waits for a step of an experiment is laid out in full when editing or annotating. */
html:not([data-rv-mode="preview"]) [data-waiting]{display:revert!important}
html:not([data-rv-mode="preview"]) .invite[data-waiting],html:not([data-rv-mode="preview"]) .invite [data-waiting]{opacity:.7}
#rv-pins{position:absolute;left:0;top:0;width:0;height:0}
.rv-pin{position:absolute;z-index:50;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;border:2px solid #fff;background:#a8502d;color:#fff;font:700 12px/20px Arial,sans-serif;text-align:center;box-shadow:0 1px 6px rgba(0,0,0,.35);pointer-events:none}
.rv-pin[data-current]{background:#477caa}
html[data-rv-mode="preview"] #rv-pins{display:none}
`;

function waitUntilReady() {
  return new Promise((resolve) => {
    const started = Date.now();
    const check = () => {
      const page = inside();
      if (page && page.documentElement.dataset.ready === 'true' && hooks()) resolve(true);
      else if (Date.now() - started > 12000) resolve(false);
      else setTimeout(check, 60);
    };
    check();
  });
}

function install(page) {
  page.documentElement.dataset.rvMode = state.mode;
  page.head.append(Object.assign(page.createElement('style'), { id: 'rv-style', textContent: FRAME_STYLE }));
  const pins = page.createElement('div');
  pins.id = 'rv-pins';
  pins.setAttribute('aria-hidden', 'true');
  page.body.append(pins);
  page.addEventListener('click', onFrameClick, true);
  frame.contentWindow.addEventListener('resize', placePins);
  new frame.contentWindow.ResizeObserver(placePins).observe(page.body);
}

function onFrameClick(event) {
  if (state.mode === 'preview') return;
  const hit = event.target.closest ? event.target : event.target.parentElement;
  if (!hit) return;
  if (state.mode === 'edit') {
    const inserted = hit.closest('[data-rv-insert]');
    const node = hit.closest('[data-copy]');
    if (!inserted && !node) return;
    event.preventDefault();
    event.stopPropagation();
    if (inserted) select(inserted.dataset.rvInsert);
    else editKey(node.dataset.copy, node);
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  const element = hit.closest('[data-target]') ?? hit.closest('[data-copy]') ?? hit.closest('section[id], main[id]');
  if (!element) return;
  const box = element.getBoundingClientRect();
  const canvas = hit.closest('canvas');
  let datum;
  if (canvas?.datumAt) {
    const area = canvas.getBoundingClientRect();
    datum = canvas.datumAt(event.clientX - area.left, event.clientY - area.top) ?? undefined;
  }
  const key = element.dataset.copy;
  prune();
  const item = {
    id: newId(), type: 'annotation', route: route(), section: sectionOf(element), target: targetId(element),
    viewport: viewportNow(false),
    ...(key ? { contentKey: key, sourcePath: state.registry.get(key)?.sourcePath } : {}),
    comment: '',
    position: { x: clamp((event.clientX - box.left) / box.width), y: clamp((event.clientY - box.top) / box.height) },
    ...(datum ? { datum } : {}),
    status: 'open',
  };
  state.items.push(item);
  save();
  select(item.id, { focus: true });
}

/** Put every saved change into the page as it is now. Conflicts are never applied. */
function applyAll() {
  const page = inside();
  const copy = hooks();
  if (!page || !copy) return;
  const known = new Set(copy.keys());
  copy.clear();
  for (const item of state.items) {
    if (item.type !== 'copy-edit' || item.status === 'conflict' || !known.has(item.contentKey)) continue;
    try {
      copy.setOverride(item.contentKey, item.replacement);
    } catch (error) {
      copy.setOverride(item.contentKey, null);
      console.warn(`Could not render the edit of ${item.contentKey}:`, error);
    }
  }
  applyStructure(page);
  markSelected();
  placePins();
}

/** Inserted, removed and moved passages, shown in place. */
function applyStructure(page) {
  for (const old of page.querySelectorAll('[data-rv-insert]')) old.remove();
  for (const old of page.querySelectorAll('[data-rv-removed]')) old.removeAttribute('data-rv-removed');
  for (const item of state.items) {
    if (item.status === 'conflict' || !item.contentKey) continue;
    const node = copyNode(page, item.contentKey);
    if (!node) continue;
    if (item.type === 'remove') node.setAttribute('data-rv-removed', '');
    if (item.type === 'reorder') {
      const other = copyNode(page, item.datum.relativeTo);
      if (other && other !== node) other[item.datum.placement === 'before' ? 'before' : 'after'](node);
    }
    if (item.type === 'insert') {
      const added = page.createElement(node.tagName);
      added.className = node.className;
      added.dataset.rvInsert = item.id;
      added.textContent = item.replacement;
      let last = node;
      while (last.nextElementSibling?.hasAttribute('data-rv-insert')) last = last.nextElementSibling;
      last.after(added);
    }
  }
}

/** A comment whose component is no longer on its page is flagged, never moved to something else. */
function checkTargets() {
  const page = inside();
  if (!page) return;
  let changed = false;
  state.items = state.items.map((item) => {
    if (item.type !== 'annotation' || item.route !== route()) return item;
    const found = findTarget(page, item.target);
    if (!found && item.status !== 'conflict') { changed = true; return { ...item, status: 'conflict', conflict: TARGET_GONE }; }
    if (found && item.conflict === TARGET_GONE) {
      changed = true;
      const { conflict, ...rest } = item;
      return { ...rest, status: 'open' };
    }
    return item;
  });
  if (changed) save();
}

function placePins() {
  const page = inside();
  const layer = page?.getElementById('rv-pins');
  if (!layer) return;
  const view = frame.contentWindow;
  const pins = [];
  state.items.filter((item) => item.type === 'annotation').forEach((item, index) => {
    if (item.route !== route() || !item.position || item.status === 'conflict') return;
    const element = findTarget(page, item.target);
    if (!element) return;
    const box = element.getBoundingClientRect();
    const pin = page.createElement('span');
    pin.className = 'rv-pin';
    pin.textContent = String(index + 1);
    pin.style.left = `${box.left + view.scrollX + item.position.x * box.width}px`;
    pin.style.top = `${box.top + view.scrollY + item.position.y * box.height}px`;
    if (item.id === state.selected) pin.setAttribute('data-current', '');
    pins.push(pin);
  });
  layer.replaceChildren(...pins);
}

function markSelected(scroll) {
  const page = inside();
  if (!page) return;
  for (const old of page.querySelectorAll('[data-rv-selected]')) old.removeAttribute('data-rv-selected');
  const item = byId(state.selected);
  let element = null;
  if (item?.type === 'insert') element = page.querySelector(`[data-rv-insert="${CSS.escape(item.id)}"]`);
  else if (item && item.route === route()) element = item.type === 'annotation' ? findTarget(page, item.target) : copyNode(page, item.contentKey);
  else if (state.editingKey) element = copyNode(page, state.editingKey);
  if (!element) return;
  element.setAttribute('data-rv-selected', '');
  if (scroll) element.scrollIntoView({ block: 'center' });
}

async function onFrameLoad() {
  if (!inside() || frame.contentWindow.location.href === 'about:blank') {
    if (frame.src !== 'about:blank' && !inside()) {
      state.notices = [{ text: 'The preview has left the site, so it cannot be reviewed.', action: ['Back to the story', () => go('/')] }];
      renderPanel();
    }
    return;
  }
  const ready = await waitUntilReady();
  const page = inside();
  if (!page) return;
  if (!ready) {
    state.notices.push({ text: 'This page did not finish loading its text, so it cannot be edited here.' });
    renderPanel();
    return;
  }
  install(page);
  fit();
  checkTargets();
  applyAll();
  const path = frame.contentWindow.location.pathname;
  $('rv-route').value = [...$('rv-route').options].some((option) => option.value === path) ? path : '/';
  history.replaceState(null, '', `#${path}`);
  if (state.pendingSelect) {
    const id = state.pendingSelect;
    state.pendingSelect = null;
    select(id, { scroll: true });
  } else {
    state.editingKey = null;
    renderPanel();
  }
}

function go(path) {
  frame.src = path;
}

function reload() {
  const view = frame.contentWindow;
  const top = inside() ? view.scrollY : 0;
  frame.addEventListener('load', () => setTimeout(() => inside() && frame.contentWindow.scrollTo(0, top), 400), { once: true });
  view.location.reload();
}

// ---------------------------------------------------------------- modes and widths

function setMode(mode) {
  state.mode = mode;
  for (const button of document.querySelectorAll('[data-mode]')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  const page = inside();
  if (page) page.documentElement.dataset.rvMode = mode;
  // Changing mode shows or hides the text that waits on an experiment, and with it some figures.
  if (page) frame.contentWindow.dispatchEvent(new Event('resize'));
  if (mode === 'preview') { state.selected = null; state.editingKey = null; prune(); }
  markSelected();
  placePins();
  renderPanel();
}

function fit() {
  const stage = $('rv-stage');
  const holder = $('rv-fit');
  document.body.dataset.viewport = state.viewport;
  const size = VIEWPORTS[state.viewport];
  if (!size) {
    for (const element of [holder, frame]) element.removeAttribute('style');
    $('rv-scale').textContent = '';
    return;
  }
  // A scrollbar that takes up room would make the page narrower than asked for, so the frame is widened by it.
  const page = inside();
  const scrollbar = page ? Math.max(0, frame.contentWindow.innerWidth - page.documentElement.clientWidth) : 0;
  const width = size.width + scrollbar;
  const scale = Math.min(1, (stage.clientWidth - 30) / width);
  const height = state.viewport === 'desktop' ? Math.max(size.height, Math.floor((stage.clientHeight - 30) / scale)) : size.height;
  frame.style.cssText = `width:${width}px;height:${height}px;transform:scale(${scale});transform-origin:top left`;
  holder.style.cssText = `width:${Math.round(width * scale)}px;height:${Math.round(height * scale)}px`;
  $('rv-scale').textContent = scale < 1 ? `${size.width} px wide, shown at ${Math.round(scale * 100)}%` : `${size.width} px wide`;
}

function setViewport(viewport) {
  state.viewport = viewport;
  for (const button of document.querySelectorAll('[data-viewport]')) button.setAttribute('aria-pressed', String(button.dataset.viewport === viewport));
  fit();
  setTimeout(placePins, 250);
}

function showPanel(show) {
  document.body.classList.toggle('rv-panel-hidden', !show);
  $('rv-toggle').setAttribute('aria-expanded', String(show));
  fit();
}

// ---------------------------------------------------------------- editing

function select(id, { scroll = false, focus = false } = {}) {
  const item = byId(id);
  if (!item) return;
  prune(id);
  if (item.route !== route() && item.type !== 'insert' && findRouteOption(item.route)) {
    state.pendingSelect = id;
    go(findRouteOption(item.route));
    return;
  }
  state.selected = id;
  state.editingKey = null;
  if (state.mode === 'preview') setMode(item.type === 'annotation' ? 'annotate' : 'edit');
  showPanel(true);
  markSelected(scroll);
  placePins();
  renderPanel();
  if (focus) $('rv-editor').querySelector('textarea')?.focus();
}

const findRouteOption = (itemRoute) => [...$('rv-route').options].map((option) => option.value)
  .find((value) => value === itemRoute || value === `${itemRoute}/`);

/** Open a content key for editing. An item is only created once the text differs from the original. */
function editKey(key, node) {
  prune();
  const existing = state.items.find((item) => item.type === 'copy-edit' && item.contentKey === key);
  if (existing) { select(existing.id); return; }
  state.selected = null;
  state.editingKey = key;
  if (state.mode !== 'edit') setMode('edit');
  showPanel(true);
  markSelected(!node);
  renderPanel();
  $('rv-editor').querySelector('textarea')?.focus();
}

function writeCopy(key, value, note) {
  const original = originalOf(key);
  let item = state.items.find((each) => each.type === 'copy-edit' && each.contentKey === key);
  const copy = hooks();
  note.textContent = '';
  if (copy?.keys().includes(key)) {
    try {
      copy.setOverride(key, value === original ? null : value);
    } catch (error) {
      copy.setOverride(key, item ? item.replacement : null);
      note.textContent = `This text cannot be shown yet: ${error.message}. The last version that could be shown is kept.`;
      return;
    }
  }
  if (value === original) {
    if (item) state.items = state.items.filter((each) => each !== item);
    state.selected = null;
    state.editingKey = key;
  } else if (item) {
    item.replacement = value;
    item.viewport = viewportNow(true);
  } else {
    const node = inside() ? copyNode(inside(), key) : null;
    item = {
      id: newId(), type: 'copy-edit', route: route(), section: sectionOf(node),
      target: node?.closest('[data-target]')?.dataset.target ?? `content:${key}`, viewport: viewportNow(true),
      sourcePath: state.registry.get(key)?.sourcePath, contentKey: key, original, replacement: value, status: 'open',
    };
    state.items.push(item);
    state.selected = item.id;
    state.editingKey = null;
  }
  save();
  markSelected();
  renderList();
}

function structural(type, key, extra) {
  const node = inside() ? copyNode(inside(), key) : null;
  const item = {
    id: newId(), type, route: route(), section: sectionOf(node), target: `content:${key}`, viewport: viewportNow(true),
    sourcePath: state.registry.get(key)?.sourcePath, contentKey: key, status: 'open', ...extra,
  };
  if (type !== 'insert') state.items = state.items.filter((each) => !(each.type === type && each.contentKey === key));
  state.items.push(item);
  save();
  applyStructure(inside());
  select(item.id, { focus: type === 'insert' });
}

function move(key, direction) {
  const node = copyNode(inside(), key);
  let other = node?.[direction === 'up' ? 'previousElementSibling' : 'nextElementSibling'];
  while (other && !other.dataset.copy) other = other[direction === 'up' ? 'previousElementSibling' : 'nextElementSibling'];
  if (!other) return false;
  const placement = direction === 'up' ? 'before' : 'after';
  structural('reorder', key, {
    datum: { placement, relativeTo: other.dataset.copy },
    comment: `Move this passage ${placement} the one with content key ${other.dataset.copy}.`,
  });
  return true;
}

function remove(id) {
  const item = byId(id);
  if (!item) return;
  state.items = state.items.filter((each) => each !== item);
  state.selected = null;
  save();
  if (item.type === 'reorder') reload();
  else applyAll();
  renderPanel();
}

// ---------------------------------------------------------------- the panel

function field(label, value, onInput, { rows = 4, placeholder } = {}) {
  const id = `rv-field-${Math.random().toString(36).slice(2, 8)}`;
  const area = make('textarea', { id, rows, placeholder, spellcheck: 'true' });
  area.value = value;
  area.addEventListener('input', () => onInput(area.value));
  return [make('label', { for: id, text: label }), area];
}

function structureButtons(key, note) {
  return make('div', { class: 'rv-actions' },
    make('button', { type: 'button', text: 'Add a passage after', onclick: () => structural('insert', key, { replacement: 'New text', datum: { placement: 'after', relativeTo: key } }) }),
    make('button', { type: 'button', text: 'Remove', onclick: () => structural('remove', key, { original: originalOf(key) }) }),
    make('button', { type: 'button', text: 'Move up', onclick: () => { if (!move(key, 'up')) note.textContent = 'There is no passage before this one to move past.'; } }),
    make('button', { type: 'button', text: 'Move down', onclick: () => { if (!move(key, 'down')) note.textContent = 'There is no passage after this one to move past.'; } }));
}

function renderEditor() {
  const holder = $('rv-editor');
  const item = byId(state.selected);
  const key = item?.type === 'copy-edit' ? item.contentKey : state.editingKey;
  holder.hidden = !(item || key);
  if (holder.hidden) { holder.replaceChildren(); return; }
  const note = make('p', { class: 'rv-meta', role: 'status' });
  const parts = [];
  const kicker = (label, id) => make('p', { class: 'rv-kicker' }, `${label} \u00b7 `, make('code', { text: id }));
  const done = make('button', { type: 'button', class: 'rv-link', text: 'Close', onclick: () => { state.selected = null; state.editingKey = null; prune(); markSelected(); placePins(); renderPanel(); } });

  if (key && (!item || item.type === 'copy-edit')) {
    const source = state.registry.get(key);
    const conflict = item?.status === 'conflict';
    parts.push(kicker('Copy edit', key));
    if (source) parts.push(make('p', { class: 'rv-meta', text: source.sourcePath }));
    if (conflict) {
      parts.push(make('div', { class: 'rv-notice' }, item.conflict,
        make('p', { class: 'rv-kicker', text: 'Original when this was written' }), make('p', { class: 'rv-original', text: item.original }),
        make('p', { class: 'rv-kicker', text: 'Text now' }), make('p', { class: 'rv-original', text: originalOf(key) ?? '(this key no longer exists)' }),
        originalOf(key) === undefined ? null : make('button', { type: 'button', text: 'Apply my edit to the text as it is now', onclick: () => {
          const { conflict: dropped, ...rest } = item;
          Object.assign(item, rest, { original: originalOf(key), status: 'open' });
          delete item.conflict;
          save();
          applyAll();
          renderPanel();
        } })));
    } else {
      parts.push(make('p', { class: 'rv-original', text: originalOf(key) ?? '' }));
    }
    parts.push(...field('Revised text', item ? item.replacement : originalOf(key) ?? '', (value) => { if (!conflict) writeCopy(key, value, note); else { item.replacement = value; save(); } }));
    const actions = make('div', { class: 'rv-actions' },
      make('button', { type: 'button', class: 'rv-link', text: 'Restore original', onclick: () => {
        if (item) state.items = state.items.filter((each) => each !== item);
        state.selected = null;
        state.editingKey = key;
        save();
        applyAll();
        renderPanel();
      } }), done);
    parts.push(actions, note);
    if (inside() && copyNode(inside(), key) && !conflict) parts.push(structureButtons(key, note));
  } else if (item.type === 'annotation') {
    parts.push(kicker('Visual', item.target));
    parts.push(make('p', { class: 'rv-meta', text: `${item.route} \u00b7 ${item.section} \u00b7 ${item.viewport.mode} ${item.viewport.width}\u00d7${item.viewport.height}${item.datum ? ` \u00b7 ${JSON.stringify(item.datum)}` : ''}` }));
    if (item.conflict) parts.push(make('div', { class: 'rv-notice', text: item.conflict }));
    parts.push(...field('Comment', item.comment, (value) => { item.comment = value; save(); renderList(); }, { placeholder: 'What should change here, and why?' }));
    parts.push(make('div', { class: 'rv-actions' },
      make('button', { type: 'button', class: 'rv-link', text: 'Delete comment', onclick: () => remove(item.id) }), done), note);
  } else {
    const titles = { insert: 'Insert after', remove: 'Remove', reorder: 'Move' };
    parts.push(kicker(titles[item.type], item.contentKey));
    if (item.sourcePath) parts.push(make('p', { class: 'rv-meta', text: item.sourcePath }));
    if (item.conflict) parts.push(make('div', { class: 'rv-notice', text: item.conflict }));
    if (item.type === 'insert') {
      parts.push(...field('Text to insert', item.replacement, (value) => {
        item.replacement = value;
        save();
        const added = inside()?.querySelector(`[data-rv-insert="${CSS.escape(item.id)}"]`);
        if (added) added.textContent = value;
        renderList();
      }));
    }
    if (item.type === 'remove') parts.push(make('p', { class: 'rv-original', text: item.original }));
    parts.push(...field('Note (optional)', item.comment ?? '', (value) => { item.comment = value; save(); }, { rows: 2 }));
    parts.push(make('div', { class: 'rv-actions' },
      make('button', { type: 'button', class: 'rv-link', text: 'Undo this change', onclick: () => remove(item.id) }), done), note);
  }
  if (item) {
    parts.push(make('div', { class: 'rv-actions' }, make('button', { type: 'button', text: item.status === 'resolved' ? 'Reopen' : 'Mark as resolved', onclick: () => {
      if (item.status === 'conflict') return;
      item.status = item.status === 'resolved' ? 'open' : 'resolved';
      save();
      renderPanel();
    } })));
  }
  holder.replaceChildren(...parts);
}

const LABELS = { 'copy-edit': 'Copy edit', annotation: 'Visual', insert: 'Insert', remove: 'Remove', reorder: 'Move' };

function renderList() {
  $('rv-count').textContent = String(state.items.length);
  const list = $('rv-list');
  if (!state.items.length) {
    list.replaceChildren(make('p', { class: 'rv-empty', text: 'Nothing yet. Feedback is saved in this browser as you write it.' }));
    return;
  }
  const out = [];
  for (const itemRoute of [...new Set(state.items.map((item) => item.route))]) {
    const inRoute = state.items.filter((item) => item.route === itemRoute);
    for (const section of [...new Set(inRoute.map((item) => item.section))]) {
      out.push(make('p', { class: 'rv-group-title', text: `${itemRoute} \u00b7 ${section}` }));
      for (const item of inRoute.filter((each) => each.section === section)) {
        const summary = item.type === 'annotation' ? item.comment || '(no comment yet)'
          : item.type === 'remove' ? item.original : item.type === 'reorder' ? item.comment : item.replacement;
        out.push(make('button', { type: 'button', class: 'rv-item', 'data-status': item.status, 'aria-current': String(item.id === state.selected), onclick: () => select(item.id, { scroll: true }) },
          make('span', { class: 'rv-kicker' }, `${LABELS[item.type]} \u00b7 `, make('code', { text: item.contentKey ?? item.target })),
          make('span', { text: summary.length > 150 ? `${summary.slice(0, 150)}\u2026` : summary }),
          make('span', { class: 'rv-status', text: `${item.status === 'conflict' ? 'Conflict: not applied' : item.status} \u00b7 ${item.viewport.mode === 'all' ? 'all widths' : `${item.viewport.mode} ${item.viewport.width}\u00d7${item.viewport.height}`}` })));
      }
    }
  }
  list.replaceChildren(...out);
}

function renderFind() {
  const query = $('rv-find').value.trim().toLowerCase();
  const results = $('rv-find-results');
  const copy = hooks();
  if (!query || !copy) { results.replaceChildren(); return; }
  const found = copy.keys().filter((key) => key.toLowerCase().includes(query) || String(copy.current(key)).toLowerCase().includes(query)).slice(0, 30);
  results.replaceChildren(...(found.length ? found.map((key) => make('button', { type: 'button', class: 'rv-item', onclick: () => editKey(key) },
    make('span', { class: 'rv-kicker' }, make('code', { text: key })),
    make('span', { text: String(copy.current(key)).slice(0, 120) }))) : [make('p', { class: 'rv-empty', text: 'No text on this page matches.' })]));
}

function renderPanel() {
  const { revision, modelVersion } = state.baseline;
  $('rv-baseline').textContent = `Baseline ${revision.length > 24 ? `${revision.slice(0, 12)}${revision.includes('+') ? revision.slice(revision.indexOf('+')) : ''}` : revision}${modelVersion ? ` \u00b7 model ${modelVersion}` : ''}`;
  $('rv-baseline').title = revision;
  $('rv-hint').textContent = HINTS[state.mode];
  $('rv-notices').replaceChildren(...state.notices.map((notice, index) => make('div', { class: 'rv-notice' }, notice.text,
    make('div', {}, notice.action ? make('button', { type: 'button', text: notice.action[0], onclick: notice.action[1] }) : null,
      make('button', { type: 'button', class: 'rv-link', text: 'Dismiss', onclick: () => { state.notices.splice(index, 1); renderPanel(); } })))));
  renderEditor();
  renderList();
  renderFind();
}

// ---------------------------------------------------------------- export and import

function currentPacket() {
  prune();
  return packet({ baselineRevision: state.baseline.revision, modelVersion: state.baseline.modelVersion, items: state.items });
}

function download(name, type, body) {
  const link = make('a', { href: URL.createObjectURL(new Blob([body], { type })), download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function fileStem() {
  return `simpletemp-review-${state.baseline.revision.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}`;
}

function exportFiles(which) {
  const out = currentPacket();
  const problems = validate(out);
  const status = $('rv-export-status');
  if (problems.length) { status.textContent = `Not exported: ${problems.join(' ')}`; return; }
  if (which !== 'md') download(`${fileStem()}.json`, 'application/json', `${JSON.stringify(out, null, 2)}\n`);
  if (which !== 'json') download(`${fileStem()}.md`, 'text/markdown', markdown(out));
  status.textContent = `Exported ${out.feedback.length} item${out.feedback.length === 1 ? '' : 's'}.`;
  renderPanel();
}

async function copyMarkdown() {
  const body = markdown(currentPacket());
  const status = $('rv-export-status');
  try {
    await navigator.clipboard.writeText(body);
    status.textContent = 'Markdown copied.';
  } catch {
    const area = make('textarea', { class: 'rv-visually-hidden' });
    area.value = body;
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    status.textContent = copied ? 'Markdown copied.' : 'Copying was blocked by the browser. Download the Markdown instead.';
  }
}

async function importFile(file) {
  const status = $('rv-export-status');
  let incoming;
  try {
    incoming = JSON.parse(await file.text());
  } catch {
    status.textContent = 'That file is not JSON.';
    return;
  }
  const problems = validate(incoming);
  if (problems.length) { status.textContent = `Not imported: ${problems.slice(0, 4).join(' ')}`; return; }
  state.items = reconcile(merge(state.items, incoming.feedback), originalOf);
  const conflicts = state.items.filter((item) => item.status === 'conflict').length;
  if (incoming.baselineRevision !== state.baseline.revision) {
    state.notices.push({ text: `The imported packet was written against revision ${incoming.baselineRevision.slice(0, 12)}. The site is now at ${state.baseline.revision.slice(0, 12)}. Edits whose original text has changed are marked as conflicts and are not applied.` });
  }
  save();
  checkTargets();
  applyAll();
  status.textContent = `Imported ${incoming.feedback.length} item${incoming.feedback.length === 1 ? '' : 's'}${conflicts ? `; ${conflicts} in conflict` : ''}.`;
  renderPanel();
}

// ---------------------------------------------------------------- start

async function start() {
  $('rv-toggle').before(make('span', { id: 'rv-scale', class: 'rv-route' }));
  try {
    state.baseline = await fetch('/review/api/baseline').then((response) => response.json());
  } catch {
    state.notices.push({ text: 'The baseline revision could not be read. Start the tool with python review/serve.py so exports name the revision they were written against.' });
  }
  for (const name of CONTENT_FILES) {
    const file = await fetch(`/content/${name}.json`).then((response) => response.json()).catch(() => ({}));
    for (const [key, value] of Object.entries(file)) {
      if (!key.startsWith('_')) state.registry.set(key, { original: value, sourcePath: `public/content/${name}.json` });
    }
  }

  let stored = null;
  try {
    stored = JSON.parse(localStorage.getItem(STORE) ?? 'null');
  } catch {
    stored = null;
  }
  if (stored && stored.schemaVersion === SCHEMA_VERSION && Array.isArray(stored.items)) {
    state.items = reconcile(stored.items, originalOf);
    const conflicts = state.items.filter((item) => item.status === 'conflict').length;
    if (stored.baselineRevision !== state.baseline.revision) {
      state.notices.push({ text: `This feedback was saved against revision ${String(stored.baselineRevision).slice(0, 12)}. The site is now at ${state.baseline.revision.slice(0, 12)}. ${conflicts ? `${conflicts} item${conflicts === 1 ? ' no longer matches' : 's no longer match'} the current text and ${conflicts === 1 ? 'is' : 'are'} marked as a conflict, not applied.` : 'Every saved edit still matches the current text.'}` });
    }
    save();
  }

  for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => setMode(button.dataset.mode));
  for (const button of document.querySelectorAll('[data-viewport]')) button.addEventListener('click', () => setViewport(button.dataset.viewport));
  $('rv-route').addEventListener('change', (event) => go(event.target.value));
  $('rv-toggle').addEventListener('click', () => showPanel(document.body.classList.contains('rv-panel-hidden')));
  $('rv-hide').addEventListener('click', () => showPanel(false));
  $('rv-export').addEventListener('click', () => { showPanel(true); exportFiles('both'); $('rv-export-section').scrollIntoView(); });
  $('rv-download-json').addEventListener('click', () => exportFiles('json'));
  $('rv-download-md').addEventListener('click', () => exportFiles('md'));
  $('rv-copy-md').addEventListener('click', copyMarkdown);
  $('rv-import').addEventListener('change', (event) => { if (event.target.files[0]) importFile(event.target.files[0]); event.target.value = ''; });
  $('rv-find').addEventListener('input', renderFind);
  $('rv-clear').addEventListener('click', () => {
    if (!state.items.length) return;
    if (!confirm(`Delete all ${state.items.length} items of feedback saved in this browser? This cannot be undone. Export first if you may want them again.`)) return;
    state.items = [];
    state.selected = null;
    state.editingKey = null;
    save();
    reload();
    renderPanel();
  });
  window.addEventListener('resize', fit);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && (state.selected || state.editingKey) && event.target.tagName !== 'TEXTAREA') {
      state.selected = null;
      state.editingKey = null;
      markSelected();
      renderPanel();
    }
  });

  frame.addEventListener('load', onFrameLoad);
  if (window.innerWidth <= 820) showPanel(false);
  fit();
  renderPanel();
  const wanted = location.hash.slice(1);
  go([...$('rv-route').options].some((option) => option.value === wanted) ? wanted : '/');
  window.reviewTool = { state, packet: currentPacket, markdown: () => markdown(currentPacket()) };
}

start();
