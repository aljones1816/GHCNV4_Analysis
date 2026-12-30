// The part of the review tool that runs inside a page of the site.
//
// The build (review/build.mjs) and the local server (review/serve.mjs) add one
// <script type="module"> tag for this file to every HTML page they serve. It
// does nothing unless the page is inside the review shell's <iframe>. There it
// makes the page's editorial text editable in place, lets the reviewer select
// components and pin notes to them, and reports everything to the shell with
// postMessage. It keeps nothing itself: the shell owns the feedback.
//
// The page is touched as little as possible. Outlines, pins and toolbars are
// drawn in a shadow root that sits outside <body>, positioned over the page,
// so the page's own layout and styles are as they are in production.

import { ALLOWED_ATTRIBUTES, ALLOWED_TAGS, CHANNEL, parseInline, safeHref, serialize } from './core.js';

const inShell = window.parent !== window;

if (inShell && !window.__simpletempReviewAgent) {
  window.__simpletempReviewAgent = true;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

function start() {
  const root = document.documentElement;
  const file = location.pathname.split('/').pop() || 'index.html';
  const page = root.dataset.page || file.replace(/\.html?$/i, '') || 'index';

  // Counts the changes made in this page. The shell says which count it had heard of when it
  // wrote a message, so that one written before it knew of the latest change is not obeyed.
  let changes = 0;
  const post = (type, data = {}) => window.parent.postMessage({ channel: CHANNEL, from: 'agent', type, page, file, changes, ...data }, '*');

  let mode = 'preview';
  let editing = null;          // the [data-id] element being edited in place
  let popover = null;          // { element, input } while a label is edited through a text field
  let selected = null;         // the element the toolbar belongs to
  let hovered = null;
  let pending = null;          // { element, position } while the shell's note composer is open
  let pins = [];
  let flash = null;

  const originals = new Map();   // data-id -> { text, html }
  const elements = new Map();    // data-id -> element
  const chips = new Map();       // data-id -> Map(value name -> [the page's own [data-value] nodes])
  const applied = new Map();     // data-id -> html of the reviewer's version
  const duplicates = new Set();
  const flows = new Map();       // flow id -> { element, original, keys: WeakMap, section }
  let addedCount = 0;

  /* ---------- Reading the page ---------- */

  const isOurs = (node) => node instanceof Element && (node.hasAttribute('data-review-ui') || node.closest('[data-review-ui]'));
  const sectionOf = (element) => element.closest('[data-section]')?.dataset.section || '';
  const escapeId = (id) => (window.CSS && CSS.escape ? CSS.escape(id) : String(id).replace(/"/g, '\\"'));
  const isSvg = (element) => element instanceof SVGElement;

  function isVisible(element) {
    if (!element || !element.isConnected) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    if (element.checkVisibility) return element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    return getComputedStyle(element).visibility !== 'hidden';
  }

  /** The element's content as HTML, without anything this tool or a figure's script put there. */
  function snapshot(element) {
    const copy = element.cloneNode(true);
    for (const node of copy.querySelectorAll('[data-review-ui]')) node.remove();
    for (const node of copy.querySelectorAll('[data-value]')) node.textContent = '';
    for (const node of [copy, ...copy.querySelectorAll('*')]) {
      for (const name of ['contenteditable', 'spellcheck', 'data-review-editing']) node.removeAttribute(name);
    }
    return copy.innerHTML;
  }

  /** Remember the page's own live-value nodes, so they can be put back with their identity intact. */
  function rememberChips(id, element) {
    const stash = chips.get(id) || new Map();
    for (const node of element.querySelectorAll('[data-value]')) {
      const list = stash.get(node.dataset.value) || [];
      if (!list.includes(node)) list.push(node);
      stash.set(node.dataset.value, list);
    }
    chips.set(id, stash);
  }

  function sanitise(fragment) {
    for (const node of [...fragment.querySelectorAll('*')]) {
      const name = node.tagName.toLowerCase();
      if (!ALLOWED_TAGS.includes(name)) {
        node.replaceWith(...node.childNodes);
        continue;
      }
      for (const attribute of [...node.attributes]) {
        const lower = attribute.name.toLowerCase();
        if (!ALLOWED_ATTRIBUTES.includes(lower) || (lower === 'href' && !safeHref(attribute.value))) node.removeAttribute(attribute.name);
      }
    }
  }

  /** Replace an element's content with `html`, re-using the page's own live-value nodes. */
  function setContent(id, element, html) {
    if (isSvg(element)) {
      // A template's content is inert: nothing in it loads or runs.
      const holder = document.createElement('template');
      holder.innerHTML = html;
      element.textContent = holder.content.textContent;
      return;
    }
    rememberChips(id, element);
    const template = document.createElement('template');
    template.innerHTML = html;
    sanitise(template.content);
    const used = new Map();
    for (const placeholder of template.content.querySelectorAll('[data-value]')) {
      const name = placeholder.dataset.value;
      const index = used.get(name) || 0;
      used.set(name, index + 1);
      const own = chips.get(id)?.get(name)?.[index];
      if (own) placeholder.replaceWith(own);
      else placeholder.textContent = placeholder.textContent || '…';
    }
    element.replaceChildren(template.content);
  }

  function textOf(element) {
    return isSvg(element) ? element.textContent.replace(/\s+/g, ' ').trim() : serialize(element);
  }

  function capture(element) {
    const id = element.dataset.id;
    if (!id || element.hasAttribute('data-review-added')) return;
    const known = elements.get(id);
    if (known && known !== element && known.isConnected) {
      duplicates.add(id);
      return;
    }
    elements.set(id, element);
    if (!originals.has(id)) originals.set(id, { text: textOf(element), html: isSvg(element) ? element.textContent : snapshot(element) });
    if (!isSvg(element)) rememberChips(id, element);
    // A figure that draws itself again brings back the shipped text: put the reviewer's version back.
    if (applied.has(id) && known !== element) setContent(id, element, applied.get(id));
  }

  function keyOf(flow, child) {
    if (child.hasAttribute('data-review-added')) return `added:${child.dataset.id}`;
    if (child.dataset.id) return `text:${child.dataset.id}`;
    if (child.dataset.component) return `component:${child.dataset.component}`;
    // A block with neither kind of name is known by what it is and where it came in its flow.
    if (!flow.keys.has(child)) {
      const tag = child.tagName.toLowerCase();
      flow.fixed[tag] = (flow.fixed[tag] || 0) + 1;
      flow.keys.set(child, `fixed:${tag}-${flow.fixed[tag]}`);
    }
    return flow.keys.get(child);
  }

  const blocksOf = (flow) => [...flow.element.children].filter((child) => !child.hasAttribute('data-review-ui'));
  const orderOf = (flow) => blocksOf(flow).map((child) => keyOf(flow, child));

  function captureFlow(element) {
    const section = sectionOf(element);
    let id = element.dataset.flow;
    if (!id) {
      const peers = [...document.querySelectorAll('[data-flow]')].filter((each) => sectionOf(each) === section && !each.dataset.flow);
      id = `${section || page}-flow${peers.length > 1 ? `-${peers.indexOf(element) + 1}` : ''}`;
    }
    const known = flows.get(id);
    if (known && known.element === element) return;
    const flow = { id, element, section, keys: new WeakMap(), fixed: {}, original: [] };
    flow.original = orderOf(flow);
    flows.set(id, flow);
  }

  const flowOf = (block) => {
    const parent = block?.parentElement;
    if (!parent || !parent.hasAttribute('data-flow')) return null;
    return [...flows.values()].find((flow) => flow.element === parent) || null;
  };

  function scan(scope = document) {
    const within = (selector) => [
      ...(scope instanceof Element && scope.matches(selector) ? [scope] : []),
      ...scope.querySelectorAll(selector),
    ].filter((node) => !isOurs(node));
    within('[data-id]').forEach(capture);
    within('[data-flow]').forEach(captureFlow);
  }

  function describeComponent(element) {
    const sourceHolder = element.closest('[data-source]');
    return {
      kind: 'component',
      id: element.dataset.component,
      label: element.dataset.label || element.getAttribute('aria-label') || '',
      source: sourceHolder ? sourceHolder.dataset.source : '',
      section: sectionOf(element),
    };
  }

  function describeText(element) {
    const words = element.textContent.replace(/\s+/g, ' ').trim();
    const sourceHolder = element.closest('[data-source]');
    return {
      kind: 'text',
      id: element.dataset.id,
      label: `${element.tagName.toLowerCase()}: ${words.length > 48 ? `${words.slice(0, 45)}…` : words}`,
      source: sourceHolder ? sourceHolder.dataset.source : '',
      section: sectionOf(element),
    };
  }

  let inventoryTimer = null;
  function sendInventory() {
    clearTimeout(inventoryTimer);
    inventoryTimer = setTimeout(() => {
      const texts = {};
      for (const [id, element] of elements) {
        if (!element.isConnected) continue;
        const flow = flowOf(element);
        texts[id] = { text: originals.get(id).text, section: sectionOf(element), element: element.tagName.toLowerCase(), flow: flow ? flow.id : '' };
      }
      const components = {};
      for (const element of document.querySelectorAll('[data-component]')) {
        if (isOurs(element)) continue;
        const { label, source, section } = describeComponent(element);
        components[element.dataset.component] = { label, source, section };
      }
      const flowList = {};
      for (const flow of flows.values()) {
        if (flow.element.isConnected) flowList[flow.id] = { order: flow.original, section: flow.section };
      }
      post('inventory', { texts, components, flows: flowList, duplicates: [...duplicates], title: document.title, width: window.innerWidth });
    }, 120);
  }

  /* ---------- The overlay ---------- */

  const host = document.createElement('div');
  host.setAttribute('data-review-ui', '');
  host.style.cssText = 'position:absolute;top:0;left:0;width:0;height:0;z-index:2147483000;';
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font: 500 12px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .layer { position: absolute; top: 0; left: 0; }
      .box { position: absolute; pointer-events: none; border-radius: 3px; }
      .hover { outline: 1.5px dashed #6d4aff; outline-offset: 2px; }
      .selected { outline: 2px solid #6d4aff; outline-offset: 2px; background: rgba(109, 74, 255, 0.05); }
      .flash { outline: 3px solid #f5a623; outline-offset: 3px; transition: opacity 0.6s; }
      .tag { position: absolute; pointer-events: none; padding: 3px 6px; border-radius: 3px; background: #6d4aff; color: #fff;
        white-space: nowrap; max-width: 280px; overflow: hidden; text-overflow: ellipsis; }
      .mark { position: absolute; width: 3px; border-radius: 2px; background: #6d4aff; pointer-events: none; }
      .mark.removed { background: #c0392b; }
      .mark.added { background: #1e9e62; }
      .pin { position: absolute; width: 24px; height: 24px; margin: -12px 0 0 -12px; border-radius: 50% 50% 50% 2px; border: 2px solid #fff;
        background: #f5a623; color: #1c1300; font-weight: 700; font-size: 11px; display: grid; place-items: center; cursor: pointer;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35); padding: 0; }
      .pin.resolved { background: #9aa3ab; color: #fff; }
      .pin.elsewhere { opacity: 0.55; }
      .pin.pending { background: #6d4aff; color: #fff; }
      .bar { position: absolute; display: flex; gap: 2px; padding: 3px; border-radius: 6px; background: #1d1b26; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3); }
      .bar button { appearance: none; border: 0; border-radius: 4px; background: transparent; color: #fff; min-width: 30px; height: 30px; padding: 0 8px;
        cursor: pointer; white-space: nowrap; }
      .bar button:hover, .bar button:focus-visible { background: rgba(255, 255, 255, 0.16); outline: none; }
      .bar button[disabled] { opacity: 0.35; cursor: default; }
      .bar .sep { width: 1px; margin: 4px 2px; background: rgba(255, 255, 255, 0.25); }
      .field { position: absolute; display: flex; gap: 4px; padding: 6px; border-radius: 6px; background: #1d1b26; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3); }
      .field input { width: 100%; min-width: 200px; height: 32px; padding: 0 8px; border: 1px solid #6d4aff; border-radius: 4px; font-size: 14px; font-weight: 400; }
      @media (pointer: coarse) {
        .bar button { min-width: 44px; height: 44px; font-size: 14px; }
        .pin { width: 30px; height: 30px; margin: -15px 0 0 -15px; }
        .field input { height: 44px; font-size: 16px; }
      }
    </style>
    <div class="layer boxes"></div><div class="layer pins"></div><div class="layer tools"></div><div class="layer fields"></div>`;
  // Outlines are redrawn freely. Pins, the toolbar and the text field are kept from one
  // drawing to the next, so that a press on one of them is never lost to a redraw.
  const boxLayer = shadow.querySelector('.boxes');
  const pinLayer = shadow.querySelector('.pins');
  const toolLayer = shadow.querySelector('.tools');
  const fieldLayer = shadow.querySelector('.fields');
  root.appendChild(host);

  const pageStyle = document.createElement('style');
  pageStyle.setAttribute('data-review-ui', '');
  pageStyle.textContent = `
    html[data-review-mode="edit"] :is(input, select, textarea, iframe, video, audio),
    html[data-review-mode="annotate"] :is(input, select, textarea, iframe, video, audio) { pointer-events: none !important; }
    html[data-review-mode="preview"] [data-review-removed] { display: none !important; }
    html:not([data-review-mode="preview"]) [data-review-removed] { opacity: 0.4 !important; text-decoration: line-through !important; }
    html[data-review-mode="edit"] [data-id] { cursor: text !important; }
    html[data-review-mode="annotate"], html[data-review-mode="annotate"] * { cursor: crosshair !important; }
    [data-review-editing] { outline: none !important; }
    [data-review-editing] [data-value] { background: rgba(109, 74, 255, 0.14); border-radius: 3px; box-shadow: 0 0 0 1px rgba(109, 74, 255, 0.35); }
    [data-review-added]:empty::before { content: "New paragraph"; opacity: 0.45; }
  `;
  (document.head || root).appendChild(pageStyle);

  const documentRect = (element) => {
    const rect = element === root
      ? { left: -window.scrollX, top: -window.scrollY, width: root.scrollWidth, height: root.scrollHeight }
      : element.getBoundingClientRect();
    return { left: rect.left + window.scrollX, top: rect.top + window.scrollY, width: rect.width, height: rect.height };
  };

  function box(className, element) {
    const rect = documentRect(element);
    const node = document.createElement('div');
    node.className = `box ${className}`;
    Object.assign(node.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    return node;
  }

  function tag(text, element) {
    const rect = documentRect(element);
    const node = document.createElement('div');
    node.className = 'tag';
    node.textContent = text;
    node.style.left = `${Math.max(2, rect.left)}px`;
    node.style.top = `${rect.top - 24 < window.scrollY + 2 ? rect.top + rect.height + 4 : rect.top - 24}px`;
    return node;
  }

  const targetOf = (pin) => {
    if (pin.kind === 'page') return root;
    if (pin.kind === 'text') return elements.get(pin.target) || document.querySelector(`[data-id="${escapeId(pin.target)}"]`);
    return document.querySelector(`[data-component="${escapeId(pin.target)}"]`);
  };

  /** A target that cannot be seen (a stepper caption that is not the current one) is shown by what holds it. */
  function visibleStandIn(element) {
    let node = element;
    while (node && node !== root && !isVisible(node)) node = node.parentElement;
    return node || root;
  }

  let renderQueued = false;
  function render() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      draw();
    });
  }

  function draw() {
    const parts = [];
    const wantedPins = [];
    if (flash && flash.isConnected) parts.push(box('flash', flash));
    if (mode !== 'preview') {
      // What the reviewer has changed.
      for (const [id] of applied) {
        const element = elements.get(id);
        if (element && isVisible(element)) parts.push(marker(element, ''));
      }
      for (const flow of flows.values()) {
        for (const child of blocksOf(flow)) {
          if (child.hasAttribute('data-review-added') && isVisible(child)) parts.push(marker(child, 'added'));
          else if (child.hasAttribute('data-review-removed') && isVisible(child)) parts.push(marker(child, 'removed'));
          else if (child.hasAttribute('data-review-moved') && isVisible(child)) parts.push(marker(child, ''));
        }
      }
      if (hovered && hovered.isConnected && hovered !== selected && hovered !== editing) {
        parts.push(box('hover', hovered));
        if (mode === 'annotate') parts.push(tag(nameOf(hovered), hovered));
      }
      const chosen = pending ? pending.element : selected;
      if (chosen && chosen.isConnected) {
        parts.push(box('selected', chosen));
        if (mode === 'annotate') parts.push(tag(nameOf(chosen), chosen));
      }
      for (const pin of pins) {
        const element = targetOf(pin);
        if (element && (element === root || isVisible(element))) wantedPins.push([pin, element]);
      }
      if (pending) wantedPins.push([{ itemId: '', number: '+', position: pending.position, pending: true }, pending.element]);
    }
    boxLayer.replaceChildren(...parts);
    drawPins(wantedPins);
    drawToolbar();
  }

  const pinNodes = new Map();
  function drawPins(wanted) {
    const seen = new Set();
    for (const [pin, element] of wanted) {
      const key = pin.itemId || 'pending';
      seen.add(key);
      let node = pinNodes.get(key);
      if (!node) {
        node = document.createElement('button');
        node.type = 'button';
        if (pin.itemId) node.addEventListener('click', () => post('select', { itemId: pin.itemId }));
        pinNodes.set(key, node);
        pinLayer.appendChild(node);
      }
      const rect = documentRect(element);
      node.className = `pin${pin.resolved ? ' resolved' : ''}${pin.elsewhere ? ' elsewhere' : ''}${pin.pending ? ' pending' : ''}`;
      node.textContent = pin.number;
      node.title = pin.note || '';
      node.setAttribute('aria-label', pin.itemId ? `Note ${pin.number}` : 'New note');
      node.style.left = `${rect.left + (pin.position ? pin.position.x : 0.5) * rect.width}px`;
      node.style.top = `${rect.top + (pin.position ? pin.position.y : 0) * rect.height}px`;
    }
    for (const [key, node] of pinNodes) {
      if (!seen.has(key)) {
        node.remove();
        pinNodes.delete(key);
      }
    }
  }

  let toolbarFor = null;
  let toolbarState = '';
  function drawToolbar() {
    const element = mode === 'edit' && selected && selected.isConnected && !popover ? selected : null;
    if (!element) {
      toolLayer.replaceChildren();
      toolbarFor = null;
      return;
    }
    const flow = flowOf(element);
    const blocks = flow ? blocksOf(flow) : [];
    const signature = [element.dataset.id, applied.has(element.dataset.id), element.hasAttribute('data-review-removed'),
      Boolean(flow), blocks[0] === element, blocks[blocks.length - 1] === element].join('|');
    if (toolbarFor !== element || toolbarState !== signature) {
      toolbarFor = element;
      toolbarState = signature;
      toolLayer.replaceChildren(toolbar(element));
    }
    const bar = toolLayer.firstElementChild;
    if (!bar || bar.hidden) return;
    const rect = documentRect(element);
    const height = bar.offsetHeight || 36;
    const above = rect.top - height - 8 > window.scrollY + 4;
    bar.style.left = `${Math.max(4, Math.min(rect.left + rect.width - bar.offsetWidth, window.scrollX + window.innerWidth - bar.offsetWidth - 4))}px`;
    bar.style.top = `${above ? rect.top - height - 8 : rect.top + rect.height + 8}px`;
  }

  function nameOf(element) {
    if (element === root) return `Page: ${page}`;
    if (element.dataset.component) return element.dataset.label || element.dataset.component;
    return element.dataset.id || element.tagName.toLowerCase();
  }

  function marker(element, kind) {
    const rect = documentRect(element);
    const node = document.createElement('div');
    node.className = `mark ${kind}`;
    Object.assign(node.style, { left: `${Math.max(1, rect.left - 8)}px`, top: `${rect.top}px`, height: `${rect.height}px` });
    return node;
  }

  function toolbar(element) {
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Editing');
    const add = (label, title, act, disabled = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.title = title;
      button.setAttribute('aria-label', title);
      button.disabled = disabled;
      // Keep the caret where it is while a toolbar button is pressed.
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', act);
      bar.appendChild(button);
    };
    const separator = () => {
      if (!bar.children.length) return;
      const line = document.createElement('span');
      line.className = 'sep';
      bar.appendChild(line);
    };
    const id = element.dataset.id;
    const flow = flowOf(element);
    const isAdded = element.hasAttribute('data-review-added');
    const isRemoved = element.hasAttribute('data-review-removed');
    if (id && !isAdded && applied.has(id)) add('Restore original', 'Put back the original text', () => restore(id));
    if (flow) {
      const isText = Boolean(element.dataset.id);
      if (isText) {
        separator();
        const blocks = blocksOf(flow);
        add('↑', 'Move up', () => move(element, -1), blocks[0] === element);
        add('↓', 'Move down', () => move(element, 1), blocks[blocks.length - 1] === element);
      }
      separator();
      add('+ Paragraph', 'Add a paragraph below', () => addParagraph(element));
      if (isText) add(isRemoved ? 'Keep' : 'Remove', isRemoved ? 'Keep this block after all' : 'Remove this block', () => toggleRemoved(element));
    }
    if (!bar.children.length) {
      bar.hidden = true;
      return bar;
    }
    return bar;
  }

  /* ---------- Editing text ---------- */

  const usesField = (element) => isSvg(element)
    || Boolean(element.closest('button, a[href], summary, label, option, select, [role="button"], [role="tab"]'));

  function placeCaret(element, x, y) {
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const at = document.caretPositionFromPoint(x, y);
      if (at) {
        range = document.createRange();
        range.setStart(at.offsetNode, at.offset);
      }
    }
    if (!range || !element.contains(range.startContainer)) {
      range = document.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
    }
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function startEdit(element, x, y) {
    if (editing === element) return;
    finishEdit();
    selected = element;
    if (usesField(element)) {
      openField(element);
      render();
      return;
    }
    editing = element;
    element.setAttribute('contenteditable', 'true');
    element.setAttribute('spellcheck', 'true');
    element.setAttribute('data-review-editing', '');
    for (const chip of element.querySelectorAll('[data-value]')) chip.setAttribute('contenteditable', 'false');
    element.focus({ preventScroll: true });
    placeCaret(element, x, y);
    element.addEventListener('focusout', onFocusOut);
    element.addEventListener('paste', onPaste);
    element.addEventListener('drop', preventEvent);
    element.addEventListener('input', render);
    render();
  }

  const preventEvent = (event) => event.preventDefault();

  function onPaste(event) {
    event.preventDefault();
    const text = (event.clipboardData || window.clipboardData).getData('text/plain').replace(/\s*\n\s*/g, ' ');
    document.execCommand('insertText', false, text);
  }

  function onFocusOut(event) {
    // Focus moving to our own toolbar is not the end of the edit.
    if (event.relatedTarget === host) return;
    setTimeout(() => {
      if (editing && document.activeElement !== editing && document.activeElement !== host) finishEdit();
    }, 0);
  }

  /** Undo what a browser does to markup while text is typed into it. */
  function tidy(element) {
    for (const node of [...element.querySelectorAll('div, p')]) {
      node.before(document.createElement('br'));
      node.replaceWith(...node.childNodes);
    }
    for (const node of [...element.querySelectorAll('font, span:not([class]):not([data-value])')]) node.replaceWith(...node.childNodes);
    for (const node of element.querySelectorAll('[style]')) node.removeAttribute('style');
    for (const node of [...element.querySelectorAll('em, strong, i, b, a')]) {
      if (!node.textContent.trim() && !node.querySelector('[data-value]')) node.remove();
    }
    while (element.lastChild && element.lastChild.nodeName === 'BR') element.lastChild.remove();
    while (element.firstChild && element.firstChild.nodeName === 'BR') element.firstChild.remove();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.data.includes('\u00a0')) node.data = node.data.replace(/\u00a0/g, ' ');
    }
    element.normalize();
  }

  function finishEdit() {
    if (popover) closeField(true);
    if (!editing) return;
    const element = editing;
    editing = null;
    element.removeEventListener('focusout', onFocusOut);
    element.removeEventListener('paste', onPaste);
    element.removeEventListener('drop', preventEvent);
    element.removeEventListener('input', render);
    element.removeAttribute('contenteditable');
    element.removeAttribute('spellcheck');
    element.removeAttribute('data-review-editing');
    for (const chip of element.querySelectorAll('[data-value]')) chip.removeAttribute('contenteditable');
    tidy(element);
    commit(element);
    render();
  }

  function commit(element) {
    const id = element.dataset.id;
    if (element.hasAttribute('data-review-added')) {
      const flow = flowOf(element);
      if (!textOf(element)) {
        if (selected === element) selected = null;
        element.remove();
      }
      if (flow) reportFlow(flow);
      return;
    }
    const original = originals.get(id);
    if (!original) return;
    const text = textOf(element);
    if (text === original.text) {
      if (applied.has(id)) {
        applied.delete(id);
        setContent(id, element, original.html);
        changes += 1;
        post('edit', { id, text, original: original.text, reverted: true });
      }
      return;
    }
    const html = isSvg(element) ? element.textContent : snapshot(element);
    if (applied.get(id) === html) return;
    applied.set(id, html);
    changes += 1;
    post('edit', {
      id, text, html, original: original.text, section: sectionOf(element), element: element.tagName.toLowerCase(), source: describeText(element).source,
    });
  }

  function restore(id) {
    const element = elements.get(id);
    if (editing === element) {
      editing.blur();
      finishEditQuietly(element);
    }
    if (popover && popover.element === element) closeField(false);
    applied.delete(id);
    if (element) setContent(id, element, originals.get(id).html);
    changes += 1;
    post('edit', { id, text: originals.get(id).text, original: originals.get(id).text, reverted: true });
    render();
  }

  function finishEditQuietly(element) {
    editing = null;
    element.removeEventListener('focusout', onFocusOut);
    element.removeEventListener('paste', onPaste);
    element.removeEventListener('drop', preventEvent);
    element.removeEventListener('input', render);
    for (const name of ['contenteditable', 'spellcheck', 'data-review-editing']) element.removeAttribute(name);
    for (const chip of element.querySelectorAll('[data-value]')) chip.removeAttribute('contenteditable');
  }

  /* A label on a button, a link, a tab or inside an SVG cannot hold a caret
     reliably, so it is edited through a text field laid over it. The label
     itself changes as the reviewer types. */
  function openField(element) {
    const rect = documentRect(element);
    const holder = document.createElement('div');
    holder.className = 'field';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = textOf(element);
    input.setAttribute('aria-label', 'Text of this label');
    holder.appendChild(input);
    holder.style.left = `${Math.max(4, Math.min(rect.left, window.scrollX + window.innerWidth - 260))}px`;
    holder.style.top = `${rect.top + rect.height + 6}px`;
    holder.style.width = `${Math.max(240, Math.min(rect.width + 12, 420))}px`;
    popover = { element, input, holder };
    fieldLayer.replaceChildren(holder);
    const id = element.dataset.id;
    input.addEventListener('input', () => {
      if (isSvg(element)) element.textContent = input.value;
      else setContent(id, element, parseInline(input.value));
      render();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        closeField(true);
      }
      event.stopPropagation();
    });
    input.addEventListener('blur', () => setTimeout(() => {
      if (popover && popover.input === input) closeField(true);
    }, 0));
    requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
      input.select();
    });
  }

  function closeField(save) {
    if (!popover) return;
    const { element } = popover;
    popover = null;
    fieldLayer.replaceChildren();
    if (save) commit(element);
    render();
  }

  /* ---------- Blocks in a flow ---------- */

  function reportFlow(flow) {
    const blocks = blocksOf(flow);
    const original = new Set(flow.original);
    const order = orderOf(flow);
    for (const child of blocks) {
      const key = keyOf(flow, child);
      const moved = original.has(key) && !child.hasAttribute('data-review-removed') && isMoved(flow, order, key);
      child.toggleAttribute('data-review-moved', moved);
    }
    changes += 1;
    post('flow-change', {
      flow: flow.id,
      section: flow.section,
      original: flow.original,
      order,
      removed: blocks.filter((child) => child.hasAttribute('data-review-removed')).map((child) => keyOf(flow, child)),
      added: blocks.filter((child) => child.hasAttribute('data-review-added')).map((child) => ({
        key: keyOf(flow, child),
        id: child.dataset.id,
        text: textOf(child),
        html: snapshot(child),
        element: child.tagName.toLowerCase(),
        className: child.className,
      })),
      texts: Object.fromEntries(blocks.filter((child) => child.dataset.id && !child.hasAttribute('data-review-added'))
        .map((child) => [keyOf(flow, child), originals.get(child.dataset.id)?.text || ''])),
    });
    render();
  }

  // A cheap local answer to "has this block moved?", for the marker only; the shell works it out properly.
  function isMoved(flow, order, key) {
    const then = flow.original.filter((each) => order.includes(each));
    const now = order.filter((each) => flow.original.includes(each));
    const before = (list) => list[list.indexOf(key) - 1] ?? null;
    return before(then) !== before(now) && then.indexOf(key) !== now.indexOf(key);
  }

  function move(element, direction) {
    finishEdit();
    const flow = flowOf(element);
    if (!flow) return;
    const blocks = blocksOf(flow);
    const other = blocks[blocks.indexOf(element) + direction];
    if (!other) return;
    if (direction < 0) other.before(element);
    else other.after(element);
    selected = element;
    reportFlow(flow);
    element.scrollIntoView({ block: 'nearest' });
  }

  function addParagraph(after) {
    finishEdit();
    const flow = flowOf(after);
    if (!flow) return;
    const model = [after, ...blocksOf(flow)].find((child) => child.tagName === 'P' && !child.hasAttribute('data-review-added'));
    const block = document.createElement('p');
    if (model && model.className) block.className = model.className;
    addedCount += 1;
    block.dataset.id = `new-${Date.now().toString(36)}${addedCount}`;
    block.setAttribute('data-review-added', '');
    after.after(block);
    const rect = block.getBoundingClientRect();
    startEdit(block, rect.left + 2, rect.top + 2);
    block.scrollIntoView({ block: 'nearest' });
  }

  function toggleRemoved(element) {
    finishEdit();
    const flow = flowOf(element);
    if (!flow) return;
    if (element.hasAttribute('data-review-added')) {
      element.remove();
      selected = null;
    } else element.toggleAttribute('data-review-removed');
    reportFlow(flow);
  }

  /** Put a flow into the state the shell has stored for it. */
  function setFlow({ flow: id, order, added = [], removed = [] }) {
    const flow = flows.get(id);
    if (!flow || !flow.element.isConnected) return;
    const byKey = new Map(blocksOf(flow).map((child) => [keyOf(flow, child), child]));
    const wanted = new Set(added.map((each) => each.key));
    for (const [key, child] of byKey) {
      if (key.startsWith('added:') && !wanted.has(key) && child !== editing) {
        child.remove();
        byKey.delete(key);
      }
    }
    for (const each of added) {
      let block = byKey.get(each.key);
      if (!block) {
        block = document.createElement(ALLOWED_BLOCKS.includes(each.element) ? each.element : 'p');
        // A new block dresses like its neighbours of the same kind.
        const model = blocksOf(flow).find((child) => child.tagName === block.tagName && !child.hasAttribute('data-review-added'));
        if (each.className || model?.className) block.className = each.className || model.className;
        block.dataset.id = each.id;
        block.setAttribute('data-review-added', '');
        byKey.set(each.key, block);
      }
      if (block !== editing && snapshot(block) !== each.html) setContent(each.id, block, each.html);
    }
    for (const [key, child] of byKey) child.toggleAttribute('data-review-removed', removed.includes(key));
    // The stored order, with blocks it does not know (new to the page, or being written
    // right now) left just after the block they follow at the moment.
    const current = orderOf(flow).filter((key) => byKey.has(key));
    const target = order.filter((key) => byKey.has(key));
    current.forEach((key, index) => {
      if (target.includes(key)) return;
      let anchor = index - 1;
      while (anchor >= 0 && !target.includes(current[anchor])) anchor -= 1;
      target.splice(anchor >= 0 ? target.indexOf(current[anchor]) + 1 : 0, 0, key);
    });
    if (orderOf(flow).join('\n') !== target.join('\n')) {
      let previous = null;
      for (const key of target) {
        const child = byKey.get(key);
        if (previous) {
          if (previous.nextElementSibling !== child) previous.after(child);
        } else if (flow.element.firstElementChild !== child) flow.element.prepend(child);
        previous = child;
      }
    }
    const original = new Set(flow.original);
    const now = orderOf(flow);
    for (const child of blocksOf(flow)) {
      const key = keyOf(flow, child);
      child.toggleAttribute('data-review-moved', original.has(key) && !child.hasAttribute('data-review-removed') && isMoved(flow, now, key));
    }
  }

  const ALLOWED_BLOCKS = ['p', 'h2', 'h3', 'h4', 'h5', 'li', 'blockquote'];

  /* ---------- Annotating ---------- */

  /** The innermost thing under a point that a note can be attached to, then everything that holds it. */
  function chainFrom(element, x, y) {
    const chain = [];
    for (let node = element; node && node !== root; node = node.parentElement) {
      if (isOurs(node)) return [];
      const isText = node.dataset.id !== undefined && !chain.length;
      if (!isText && node.dataset.component === undefined) continue;
      const rect = node.getBoundingClientRect();
      chain.push({
        ...(node.dataset.component !== undefined ? describeComponent(node) : describeText(node)),
        position: relative(rect, x, y),
        node,
      });
    }
    const whole = { left: -window.scrollX, top: -window.scrollY, width: root.scrollWidth, height: root.scrollHeight };
    chain.push({ kind: 'page', id: page, label: `Whole page: ${page}`, source: '', section: sectionOf(element), position: relative(whole, x, y), node: root });
    return chain;
  }

  const clamp = (value) => Math.min(1, Math.max(0, value));
  const relative = (rect, x, y) => ({
    x: Number(clamp(rect.width ? (x - rect.left) / rect.width : 0.5).toFixed(3)),
    y: Number(clamp(rect.height ? (y - rect.top) / rect.height : 0.5).toFixed(3)),
  });

  const annotatable = (element) => {
    for (let node = element; node && node !== root; node = node.parentElement) {
      if (node.dataset.id !== undefined || node.dataset.component !== undefined) return node;
    }
    return null;
  };

  let pendingChain = [];
  function requestNote(element, x, y) {
    pendingChain = chainFrom(element, x, y);
    if (!pendingChain.length) return;
    pending = { element: pendingChain[0].node, position: pendingChain[0].position };
    post('annotate-request', {
      chain: pendingChain.map(({ node, ...rest }) => rest),
      client: { x, y },
      width: window.innerWidth,
    });
    render();
  }

  /* ---------- Taking over the pointer and keyboard outside Preview ---------- */

  const fromOurs = (event) => event.composedPath().includes(host);
  const elementOf = (event) => {
    const [first] = event.composedPath();
    return first instanceof Element ? first : first?.parentElement || null;
  };

  function onClick(event) {
    if (mode === 'preview') {
      // A link that leaves the site would take the page under review away with it.
      const link = elementOf(event)?.closest?.('a[href]');
      if (link && /^https?:/i.test(link.getAttribute('href')) && link.origin !== location.origin) {
        link.target = '_blank';
        link.rel = 'noopener';
      }
      return;
    }
    if (fromOurs(event) || event.altKey) return;
    const target = elementOf(event);
    event.stopImmediatePropagation();
    if (editing && editing.contains(target)) {
      // Inside the text being edited a click places the caret, and never follows a link.
      if (target.closest('a')) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (!target) return;
    if (mode === 'edit') {
      const text = target.closest('[data-id]');
      if (text && !isOurs(text)) {
        startEdit(text, event.clientX, event.clientY);
        return;
      }
      finishEdit();
      // A figure in a flow can be selected, to add a paragraph after it.
      let block = target;
      while (block && block.parentElement && !block.parentElement.hasAttribute('data-flow')) block = block.parentElement;
      selected = block && block.parentElement ? block : null;
      render();
      return;
    }
    requestNote(annotatable(target) || target, event.clientX, event.clientY);
  }

  function swallow(event) {
    if (mode === 'preview' || fromOurs(event) || event.altKey) return;
    const target = elementOf(event);
    event.stopImmediatePropagation();
    if (editing && target && editing.contains(target)) return;
    // Leave touches alone so the page still scrolls; stop a mouse press from dragging a slider or starting a selection.
    if (event.type === 'mousedown' || event.type === 'submit' || event.type === 'dblclick') event.preventDefault();
  }

  function onMove(event) {
    if (mode === 'preview' || fromOurs(event)) return;
    event.stopImmediatePropagation();
    if (event.pointerType === 'touch') return;
    const target = elementOf(event);
    let next = null;
    if (target && !isOurs(target)) {
      next = mode === 'edit' ? target.closest('[data-id]') : annotatable(target);
    }
    if (next !== hovered) {
      hovered = next;
      render();
    }
  }

  function onKeyDown(event) {
    if (event.altKey && /^Digit[123]$/.test(event.code)) {
      event.preventDefault();
      post('shortcut', { mode: ['preview', 'edit', 'annotate'][Number(event.code.slice(5)) - 1] });
      return;
    }
    if (mode === 'preview' || fromOurs(event)) return;
    if (editing) {
      event.stopImmediatePropagation();
      if (event.key === 'Escape' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        finishEdit();
      } else if (event.key === 'Enter') {
        event.preventDefault();
        document.execCommand('insertLineBreak');
      }
      return;
    }
    if (event.key === 'Escape') {
      selected = null;
      if (pending) {
        pending = null;
        post('annotate-cancel');
      }
      render();
      return;
    }
    // The page's own buttons do not act in these modes, whichever way they are pressed.
    if ((event.key === 'Enter' || event.key === ' ') && elementOf(event)?.closest('button, a, summary, [role="button"], [tabindex]')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  document.addEventListener('click', onClick, true);
  for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'dblclick', 'submit', 'change', 'contextmenu']) {
    document.addEventListener(type, swallow, { capture: true, passive: type.startsWith('touch') });
  }
  for (const type of ['pointermove', 'mousemove', 'pointerover', 'mouseover', 'pointerout', 'mouseout']) {
    document.addEventListener(type, onMove, true);
  }
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', (event) => {
    if (mode !== 'preview' && !fromOurs(event)) event.stopImmediatePropagation();
  }, true);
  document.addEventListener('pointerleave', () => {
    hovered = null;
    render();
  });

  /* ---------- Keeping the overlay in step with the page ---------- */

  window.addEventListener('resize', () => {
    render();
    post('resized', { width: window.innerWidth });
  });
  document.addEventListener('scroll', render, true);
  new ResizeObserver(render).observe(document.body);

  let scrollTimer = null;
  window.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => post('scrolled', { y: Math.round(window.scrollY) }), 250);
  }, { passive: true });

  new MutationObserver((records) => {
    let found = false;
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element) || isOurs(node) || node.hasAttribute('data-review-added')) continue;
        if (node.matches('[data-id], [data-flow], [data-component]') || node.querySelector('[data-id], [data-flow], [data-component]')) {
          scan(node);
          found = true;
        }
      }
    }
    if (found) sendInventory();
    if (mode !== 'preview' || flash) render();
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-hidden', 'style', 'open'] });

  // Layout can change without the DOM changing (a font arriving, a chart resizing).
  setInterval(() => {
    if (mode !== 'preview' && !document.hidden) render();
  }, 800);

  /* ---------- Messages from the shell ---------- */

  const handlers = {
    /** The whole of what should be on this page: the mode, the edits, the flows and the pins. */
    sync(message) {
      setMode(message.mode);
      if ((message.changes ?? 0) < changes) {
        // Written before the shell heard of the latest change here: ask for it again.
        post('resync');
        return;
      }
      const wanted = new Map((message.edits || []).map((edit) => [edit.id, edit.html]));
      for (const id of [...applied.keys()]) {
        if (wanted.has(id) || elements.get(id) === editing || (popover && popover.element === elements.get(id))) continue;
        applied.delete(id);
        const element = elements.get(id);
        if (element && originals.has(id)) setContent(id, element, originals.get(id).html);
      }
      for (const [id, html] of wanted) {
        const element = elements.get(id);
        if (!element || element === editing || (popover && popover.element === element)) continue;
        if (applied.get(id) === html && (isSvg(element) ? element.textContent : snapshot(element)) === html) continue;
        applied.set(id, html);
        setContent(id, element, html);
      }
      for (const flow of message.flows || []) setFlow(flow);
      pins = message.pins || [];
      if (typeof message.scrollTo === 'number') window.scrollTo(0, message.scrollTo);
      render();
    },
    mode(message) {
      setMode(message.mode);
    },
    pins(message) {
      pins = message.pins || [];
      render();
    },
    /** The composer was closed, or a wider target was chosen in it. */
    'annotate-target': (message) => {
      const entry = pendingChain[message.index];
      pending = entry ? { element: entry.node, position: entry.position } : null;
      render();
    },
    'annotate-done': () => {
      pending = null;
      pendingChain = [];
      render();
    },
    focus(message) {
      const element = targetOf(message);
      if (!element) return;
      const shown = visibleStandIn(element);
      if (shown !== root) shown.scrollIntoView({ block: 'center', behavior: 'auto' });
      else if (message.position) window.scrollTo(0, Math.max(0, message.position.y * root.scrollHeight - window.innerHeight / 2));
      flash = shown === root ? null : shown;
      render();
      setTimeout(() => {
        if (flash === shown) {
          flash = null;
          render();
        }
      }, 1600);
    },
  };

  function setMode(next) {
    if (!['preview', 'edit', 'annotate'].includes(next) || next === mode) {
      root.dataset.reviewMode = mode;
      return;
    }
    finishEdit();
    mode = next;
    selected = null;
    hovered = null;
    pending = null;
    root.dataset.reviewMode = mode;
    render();
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    const message = event.data;
    if (!message || message.channel !== CHANNEL || message.from !== 'shell') return;
    if (handlers[message.type]) handlers[message.type](message);
  });

  root.dataset.reviewMode = mode;
  scan();
  post('hello', { title: document.title, hash: location.hash, width: window.innerWidth, hasContract: Boolean(root.dataset.page) });
  sendInventory();
}
