// Pure logic of the review tool: how editorial text is written down, how
// feedback items are kept, compared with the page, exported and merged.
// No DOM and no storage in here, so it runs under node (tests/review.test.mjs)
// as well as in the shell and in the agent that runs inside the site's pages.

export const SCHEMA_VERSION = 1;
export const STORAGE_KEY = 'simpletemp-review:v1';
export const CHANNEL = 'simpletemp-review';

/* ---------- Viewports ---------- */

export const VIEWPORTS = {
  desktop: { name: 'desktop', label: 'Desktop', width: 1280 },
  tablet: { name: 'tablet', label: 'Tablet', width: 820 },
  mobile: { name: 'mobile', label: 'Mobile', width: 390 },
};

/** Which kind of screen a width in CSS pixels counts as. */
export function classifyViewport(width) {
  if (width < 600) return 'mobile';
  if (width < 1024) return 'tablet';
  return 'desktop';
}

/* ---------- Pages ---------- */

/** "/" for index.html, "/explorer" for explorer.html. */
export function routeFor(file) {
  const name = String(file).replace(/^.*\//, '').replace(/\.html?$/i, '');
  return name === 'index' || name === '' ? '/' : `/${name}`;
}

/* ---------- Editorial text, written down ---------- */

// Editable text is exchanged in a small Markdown-like notation, so that a
// revision packet reads as prose and still says exactly what to put in the HTML:
//   *emphasis*  **strong**  [link text](href)  {{name}} for <span data-value="name">
// Any other inline element is written as its own tag, e.g. <sup>2</sup>.
// A backslash keeps a following * [ ] \ { < literal.

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const MARKS = { EM: '*', I: '*', STRONG: '**', B: '**' };
// Attributes the tool itself puts on elements, which are never part of the copy.
const IGNORED_ATTRIBUTES = /^(contenteditable|spellcheck|style|data-review-.*|data-id|tabindex)$/i;
export const ALLOWED_TAGS = ['a', 'abbr', 'b', 'br', 'cite', 'code', 'em', 'i', 'kbd', 'mark', 'output', 'q', 's', 'small',
  'span', 'strong', 'sub', 'sup', 'u', 'var', 'wbr'];
export const ALLOWED_ATTRIBUTES = ['href', 'title', 'class', 'data-value', 'data-view', 'lang', 'id', 'for', 'rel', 'target'];

const escapeText = (text) => text
  .replace(/[\\*\[\]]/g, '\\$&')
  .replace(/\{\{/g, '\\{{')
  .replace(/<(?=[a-zA-Z/])/g, '\\<');

const escapeAttribute = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
export const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const attribute = (node, name) => (node.getAttribute ? node.getAttribute(name) : null);

function attributesOf(node) {
  const list = node.attributes ? Array.from(node.attributes) : [];
  return list
    .filter((each) => !IGNORED_ATTRIBUTES.test(each.name))
    .map((each) => ` ${each.name}="${escapeAttribute(each.value)}"`)
    .join('');
}

function serializeNode(node) {
  if (node.nodeType === TEXT_NODE) return escapeText(String(node.data ?? node.textContent ?? '').replace(/[ \t\r\n\u00a0]+/g, ' '));
  if (node.nodeType !== ELEMENT_NODE) return '';
  const tag = String(node.tagName || node.nodeName).toUpperCase();
  if (attribute(node, 'data-review-ui') !== null) return '';
  const value = attribute(node, 'data-value');
  if (value !== null) return `{{${value}}}`;
  if (tag === 'BR') return '\n';
  const inner = Array.from(node.childNodes || []).map(serializeNode).join('');
  if (MARKS[tag] && !attributesOf(node)) return inner ? `${MARKS[tag]}${inner}${MARKS[tag]}` : '';
  if (tag === 'A' && attribute(node, 'href') !== null && Array.from(node.attributes || []).every((each) => each.name === 'href' || IGNORED_ATTRIBUTES.test(each.name))) {
    return `[${inner}](${attribute(node, 'href').replace(/\)/g, '%29')})`;
  }
  // A block the browser made while the reader typed (Enter in some browsers) is only a line break.
  if (tag === 'DIV' || tag === 'P') return `\n${inner}`;
  const name = tag.toLowerCase();
  return `<${name}${attributesOf(node)}>${inner}</${name}>`;
}

/** The notation above for everything inside an element. */
export function serialize(element) {
  return Array.from(element.childNodes || []).map(serializeNode).join('')
    .replace(/ *\n */g, '\n')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * Turn the notation back into HTML. Live values come back as empty
 * <span data-value="name"></span>, which the agent swaps for the page's own
 * nodes. Only the tags and attributes listed above survive.
 */
export function parseInline(text) {
  const source = String(text);
  let position = 0;

  const parseUntil = (closer) => {
    let html = '';
    while (position < source.length) {
      if (closer && source.startsWith(closer, position)) return { html, closed: true };
      const char = source[position];
      if (char === '\\' && position + 1 < source.length) {
        html += escapeHtml(source[position + 1]);
        position += 2;
        continue;
      }
      if (char === '\n') {
        html += '<br>';
        position += 1;
        continue;
      }
      if (source.startsWith('{{', position)) {
        const end = source.indexOf('}}', position);
        const name = end === -1 ? '' : source.slice(position + 2, end);
        if (/^[\w.:-]+$/.test(name)) {
          html += `<span data-value="${escapeAttribute(name)}"></span>`;
          position = end + 2;
          continue;
        }
      }
      if (char === '*') {
        const mark = source.startsWith('**', position) ? '**' : '*';
        const start = position;
        position += mark.length;
        const inner = parseUntil(mark);
        if (inner.closed && inner.html) {
          position += mark.length;
          html += mark === '**' ? `<strong>${inner.html}</strong>` : `<em>${inner.html}</em>`;
          continue;
        }
        // No partner: the asterisk is just an asterisk.
        position = start + mark.length;
        html += mark;
        continue;
      }
      if (char === '[') {
        const start = position;
        position += 1;
        const inner = parseUntil(']');
        if (inner.closed && source[position + 1] === '(') {
          const end = source.indexOf(')', position + 2);
          if (end !== -1) {
            const href = source.slice(position + 2, end);
            position = end + 1;
            html += safeHref(href) ? `<a href="${escapeAttribute(href)}">${inner.html}</a>` : inner.html;
            continue;
          }
        }
        position = start + 1;
        html += '[';
        continue;
      }
      if (char === '<') {
        const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:\s+[a-zA-Z_:][\w:.-]*(?:="[^"]*")?)*)\s*\/?>/.exec(source.slice(position));
        if (tag) {
          position += tag[0].length;
          const name = tag[2].toLowerCase();
          if (!ALLOWED_TAGS.includes(name)) continue;
          if (tag[1]) {
            html += `</${name}>`;
            continue;
          }
          let attributes = '';
          for (const [, key, value = ''] of tag[3].matchAll(/([a-zA-Z_:][\w:.-]*)(?:="([^"]*)")?/g)) {
            const lower = key.toLowerCase();
            if (!ALLOWED_ATTRIBUTES.includes(lower)) continue;
            if (lower === 'href' && !safeHref(value)) continue;
            attributes += ` ${lower}="${value}"`;
          }
          html += `<${name}${attributes}>`;
          continue;
        }
      }
      html += escapeHtml(char);
      position += 1;
    }
    return { html, closed: false };
  };

  return parseUntil(null).html;
}

/** Links may point at the web, at another page of the site or at a place on this one. */
export function safeHref(href) {
  const value = String(href).trim();
  if (/^(https?:|mailto:|#|\.{0,2}\/)/i.test(value)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(value);
}

/** The notation with its marks taken out: what the reader sees, for lists and diffs. */
export function plainText(text) {
  return String(text ?? '')
    .replace(/\\([\\*\[\]{<])/g, '\u0000$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/\u0000/g, '')
    .trim();
}

/* ---------- Comparing two versions of a text ---------- */

/**
 * Word-by-word difference between two texts, as runs of
 * { op: 'same' | 'del' | 'ins', text }. Long texts fall back to "all of the
 * old, all of the new", which is still correct and costs nothing.
 */
export function wordDiff(before, after) {
  const a = String(before ?? '').split(/(\s+)/).filter(Boolean);
  const b = String(after ?? '').split(/(\s+)/).filter(Boolean);
  if (a.length * b.length > 400000) {
    return [{ op: 'del', text: a.join('') }, { op: 'ins', text: b.join('') }].filter((run) => run.text);
  }
  const lengths = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const runs = [];
  const push = (op, text) => {
    const last = runs[runs.length - 1];
    if (last && last.op === op) last.text += text;
    else runs.push({ op, text });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push('same', a[i]);
      i++;
      j++;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) push('del', a[i++]);
    else push('ins', b[j++]);
  }
  while (i < a.length) push('del', a[i++]);
  while (j < b.length) push('ins', b[j++]);
  return runs;
}

/* ---------- The order of blocks in a flow ---------- */

/**
 * The keys that keep their relative order in both lists, chosen so that as
 * few blocks as possible count as moved, and a paragraph before a figure:
 * figures and unnamed blocks cannot be moved in review, so when a paragraph
 * hops over a figure it is the paragraph that moved.
 */
function commonOrder(a, b) {
  const weight = (key) => (String(key).startsWith('text:') ? 1 : 100);
  const best = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i][j] = a[i] === b[j] ? best[i + 1][j + 1] + weight(a[i]) : Math.max(best[i + 1][j], best[i][j + 1]);
    }
  }
  const kept = new Set();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      kept.add(a[i]);
      i++;
      j++;
    } else if (best[i + 1][j] >= best[i][j + 1]) i++;
    else j++;
  }
  return kept;
}

/** The neighbours of a key in a list: { after, before }, null at either end. */
export function neighbours(order, key) {
  const index = order.indexOf(key);
  return { after: index > 0 ? order[index - 1] : null, before: index >= 0 && index < order.length - 1 ? order[index + 1] : null };
}

/**
 * Which of the original blocks have moved, given the order the page shipped
 * with and the order the reviewer left. Blocks added in review are not moves.
 * The fewest blocks that explain the change are reported.
 */
export function movedKeys(original, current) {
  const known = new Set(original);
  const now = current.filter((key) => known.has(key));
  const then = original.filter((key) => now.includes(key));
  const kept = commonOrder(then, now);
  return now.filter((key) => !kept.has(key));
}

/** "text:anomalies-p1" as { kind: 'text', id: 'anomalies-p1' }. */
export function parseKey(key) {
  if (key === null || key === undefined) return null;
  const at = String(key).indexOf(':');
  return { kind: key.slice(0, at), id: key.slice(at + 1) };
}

/**
 * Carry structural changes over to a page whose flow has changed since they
 * were made. Each change is tried again by the ids it names and by nothing
 * else: a removal if its block is still there, an addition or a move if the
 * block it was placed after (or before) is still there. A change the page
 * already shows is "implemented"; one that cannot be placed is "stale" and is
 * left undone.
 *
 * `changes` are { id, type, key, after, before, follows }. Returns the new order, the
 * removed keys and a verdict per change id.
 */
export function rebaseFlow(currentOrder, changes) {
  const order = [...currentOrder];
  const removed = [];
  const verdicts = {};
  const place = (key, change) => {
    const from = order.indexOf(key);
    if (from !== -1) order.splice(from, 1);
    // A block added straight after another added block goes after that one, once it is in place.
    if (change.follows && order.includes(change.follows)) {
      order.splice(order.indexOf(change.follows) + 1, 0, key);
      return true;
    }
    if (change.after !== null && change.after !== undefined && order.includes(change.after)) {
      order.splice(order.indexOf(change.after) + 1, 0, key);
      return true;
    }
    if (change.before !== null && change.before !== undefined && order.includes(change.before)) {
      order.splice(order.indexOf(change.before), 0, key);
      return true;
    }
    if (change.after === null && (change.before === null || change.before === undefined)) {
      order.unshift(key);
      return true;
    }
    if (from !== -1) order.splice(from, 0, key);
    return false;
  };
  for (const change of changes) {
    if (change.type === 'block-remove') {
      if (order.includes(change.key)) {
        removed.push(change.key);
        verdicts[change.id] = 'rebased';
      } else verdicts[change.id] = 'implemented';
    } else if (change.type === 'block-add') {
      verdicts[change.id] = place(change.key, change) ? 'rebased' : 'stale';
    } else if (change.type === 'block-move') {
      if (!order.includes(change.key)) verdicts[change.id] = 'orphaned';
      else if (neighbours(order, change.key).after === (change.after ?? null)) verdicts[change.id] = 'implemented';
      else verdicts[change.id] = place(change.key, change) ? 'rebased' : 'stale';
    }
  }
  return { order, removed, verdicts };
}

/**
 * The structural feedback a flow's state amounts to: one change per block
 * added, removed or moved. `after` and `before` name the nearest blocks that
 * shipped with the page and are staying, so that they still mean something
 * once the changes are made in the source; `follows` is set when a new block
 * comes straight after another new block.
 */
export function structuralChanges({ original, order, removed = [], added = [], texts = {} }) {
  const shipped = new Set(original);
  const staying = (key) => shipped.has(key) && !removed.includes(key);
  const nearest = (key, step) => {
    for (let index = order.indexOf(key) + step; index >= 0 && index < order.length; index += step) {
      if (staying(order[index])) return order[index];
    }
    return null;
  };
  const changes = [];
  for (const block of added) {
    if (!order.includes(block.key)) continue;
    const previous = order[order.indexOf(block.key) - 1];
    changes.push({
      type: 'block-add', key: block.key, target: block.id, element: block.element || 'p', replacement: block.text, replacementHtml: block.html,
      after: nearest(block.key, -1), before: nearest(block.key, 1),
      ...(previous && previous.startsWith('added:') ? { follows: previous } : {}),
    });
  }
  for (const key of removed) {
    if (shipped.has(key)) changes.push({ type: 'block-remove', key, target: parseKey(key).id, original: texts[key] ?? '' });
  }
  const kept = (list) => list.filter((key) => !removed.includes(key));
  for (const key of movedKeys(kept(original), kept(order))) {
    changes.push({
      type: 'block-move', key, target: parseKey(key).id, after: nearest(key, -1), before: nearest(key, 1),
      originalAfter: neighbours(kept(original), key).after,
    });
  }
  return changes;
}

/* ---------- The store of feedback ---------- */

export function emptyState() {
  return { schemaVersion: SCHEMA_VERSION, counter: 0, updatedAt: null, items: [], archived: [], flows: {}, ui: {} };
}

/** Bring anything read from storage or from a file into the shape the tool expects. */
export function normaliseState(value) {
  const state = emptyState();
  if (!value || typeof value !== 'object') return state;
  state.counter = Number.isInteger(value.counter) ? value.counter : 0;
  state.updatedAt = typeof value.updatedAt === 'string' ? value.updatedAt : null;
  state.items = Array.isArray(value.items) ? value.items.filter((item) => item && typeof item === 'object' && item.id && item.type) : [];
  state.archived = Array.isArray(value.archived) ? value.archived.filter((item) => item && item.id) : [];
  state.flows = value.flows && typeof value.flows === 'object' ? value.flows : {};
  state.ui = value.ui && typeof value.ui === 'object' ? value.ui : {};
  for (const item of [...state.items, ...state.archived]) {
    const number = Number(String(item.id).replace(/^feedback-/, ''));
    if (Number.isInteger(number) && number > state.counter) state.counter = number;
  }
  return state;
}

export const feedbackId = (number) => `feedback-${String(number).padStart(3, '0')}`;
export const feedbackNumber = (id) => Number(String(id).replace(/^feedback-/, ''));

let uidCount = 0;
export function makeUid() {
  uidCount += 1;
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}${uidCount.toString(36)}`;
}

/** Add an item to the state under the next feedback id. */
export function addItem(state, fields, now = new Date().toISOString()) {
  state.counter += 1;
  const item = {
    id: feedbackId(state.counter),
    uid: makeUid(),
    status: 'open',
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  state.items.push(item);
  return item;
}

export const flowKey = (page, flow) => `${page}::${flow}`;

/* ---------- Checking feedback against the page as it is now ---------- */

/**
 * What can be done with a copy edit, given the text the page ships with now:
 *   'apply'        the page still has the text the edit was made against
 *   'implemented'  the page already says what the edit asked for
 *   'conflict'     the page's text has changed to something else: do not apply
 *   'orphaned'     the page has no element with that id any more
 */
export function checkCopyEdit(item, currentOriginal) {
  if (currentOriginal === undefined || currentOriginal === null) return 'orphaned';
  if (currentOriginal === item.original) return 'apply';
  if (currentOriginal === item.replacement) return 'implemented';
  return 'conflict';
}

/* ---------- Export ---------- */

const EXPORTED_FIELDS = ['id', 'uid', 'type', 'status', 'route', 'page', 'sourceFile', 'section', 'target', 'targetKind', 'targetLabel',
  'element', 'flow', 'original', 'replacement', 'replacementHtml', 'annotation', 'position', 'viewport', 'viewportWidth',
  'after', 'before', 'follows', 'originalAfter', 'baselineRevision', 'check', 'currentText', 'createdAt', 'updatedAt'];

/** The machine-readable revision packet. */
export function buildPacket(state, config, now = new Date().toISOString()) {
  const feedback = state.items.map((item) => {
    const out = {};
    for (const field of EXPORTED_FIELDS) {
      if (item[field] !== undefined && item[field] !== null && item[field] !== '') out[field] = item[field];
    }
    if (item.after === null && (item.type === 'block-add' || item.type === 'block-move')) out.after = null;
    if (item.follows) {
      const leader = state.items.find((each) => each.key === item.follows && each.route === item.route);
      if (leader) out.followsFeedback = leader.id;
    }
    out.stale = item.check === 'conflict' || item.check === 'stale';
    out.orphaned = item.check === 'orphaned';
    return out;
  });
  return {
    schemaVersion: SCHEMA_VERSION,
    tool: 'simpletemp-review',
    baselineRevision: config.revision || 'unknown',
    baselineDirty: Boolean(config.dirty),
    builtAt: config.builtAt || null,
    exportedAt: now,
    pages: (config.pages || []).map((page) => ({ page: page.page, route: page.route, sourceFile: page.sourceFile })),
    summary: summarise(state.items),
    archivedCount: state.archived.length,
    feedback,
  };
}

export function summarise(items) {
  const count = (test) => items.filter(test).length;
  return {
    total: items.length,
    open: count((item) => item.status !== 'resolved'),
    resolved: count((item) => item.status === 'resolved'),
    copyEdits: count((item) => item.type === 'copy-edit'),
    structural: count((item) => item.type.startsWith('block-')),
    annotations: count((item) => item.type === 'annotation'),
    needAttention: count((item) => ['conflict', 'stale', 'orphaned'].includes(item.check)),
  };
}

const quote = (text) => String(text ?? '').split('\n').map((line) => `> ${line}`).join('\n');
const code = (text) => `\`${String(text).replace(/`/g, "'")}\``;

function anchorWords(key) {
  const parsed = parseKey(key);
  if (!parsed) return 'the start of the flow';
  if (parsed.kind === 'text') return `the element with ${code(`data-id="${parsed.id}"`)}`;
  if (parsed.kind === 'component') return `the figure with ${code(`data-component="${parsed.id}"`)}`;
  return `the unnamed block ${code(parsed.id)}`;
}

function viewportWords(item) {
  if (!item.viewport || item.viewport === 'all') return 'all viewports';
  return `${item.viewport} only${item.viewportWidth ? ` (seen at ${item.viewportWidth}px wide)` : ''}`;
}

function warning(item) {
  if (item.check === 'conflict') {
    return `\n\n⚠ **Stale.** The page's text has changed since this edit was made, and the tool did not apply it. The page now reads:\n\n${quote(item.currentText ?? '(unknown)')}\n\nCheck with the reviewer before applying.`;
  }
  if (item.check === 'stale') return '\n\n⚠ **Stale.** The place this change refers to no longer exists on the page. Check with the reviewer before applying.';
  if (item.check === 'orphaned') return '\n\n⚠ **Orphaned.** The page no longer has an element with this id. Find where the content went before acting on this.';
  if (item.check === 'implemented') return '\n\n✓ The current build already shows this change.';
  if (item.check === 'rebased') return '\n\nNote: the page around this change has been edited since it was made; the tool re-applied it by id.';
  return '';
}

function copyEditMarkdown(item) {
  return `**${item.id}** · ${code(`data-id="${item.target}"`)}${item.element ? ` · ${code(`<${item.element}>`)}` : ''} · ${code(item.sourceFile)}\n\n`
    + `Original:\n\n${quote(item.original)}\n\nReplace with:\n\n${quote(item.replacement)}${warning(item)}`;
}

function structuralMarkdown(item) {
  const head = `**${item.id}** · ${code(item.sourceFile)} · flow ${code(item.flow)}`;
  if (item.type === 'block-add') {
    return `${head}\n\nAdd a new ${code(`<${item.element || 'p'}>`)} after ${anchorWords(item.after)}`
      + `${item.before ? ` (and before ${anchorWords(item.before)})` : ''}`
      + `${item.followsFeedback ? `, directly after the paragraph added by ${item.followsFeedback}` : ''}, with a new stable ${code('data-id')} of your choosing:\n\n${quote(item.replacement)}${warning(item)}`;
  }
  if (item.type === 'block-remove') {
    return `${head}\n\nRemove the element with ${code(`data-id="${item.target}"`)}. It reads:\n\n${quote(item.original)}${warning(item)}`;
  }
  return `${head}\n\nMove the element with ${code(`data-id="${item.target}"`)} so that it comes after ${anchorWords(item.after)}`
    + `${item.before ? ` and before ${anchorWords(item.before)}` : ''}.`
    + `${item.originalAfter !== undefined ? ` It used to come after ${anchorWords(item.originalAfter)}.` : ''}${warning(item)}`;
}

function annotationMarkdown(item) {
  const target = item.targetKind === 'text' ? code(`data-id="${item.target}"`)
    : item.targetKind === 'page' ? 'the page as a whole'
      : code(`data-component="${item.target}"`);
  const parts = [`**${item.id}**`, `${target}${item.targetLabel ? ` (${item.targetLabel})` : ''}`];
  if (item.sourceFile) parts.push(`source ${code(item.sourceFile)}`);
  parts.push(viewportWords(item));
  if (item.position) parts.push(`pin at x=${item.position.x}, y=${item.position.y} of the target's box`);
  return `${parts.join(' · ')}\n\n${quote(item.annotation)}${warning(item)}`;
}

/** The human-readable revision packet, for pasting into a conversation with Claude. */
export function buildMarkdown(packet) {
  const open = packet.feedback.filter((item) => item.status !== 'resolved');
  const resolved = packet.feedback.filter((item) => item.status === 'resolved');
  const lines = [];
  lines.push('# SimpleTemp editorial revision packet', '');
  lines.push(`- Baseline revision: ${code(packet.baselineRevision)}${packet.baselineDirty ? ' (built from a working tree with uncommitted changes)' : ''}`);
  lines.push(`- Exported: ${packet.exportedAt}`);
  const count = (type) => open.filter((item) => (type === 'block' ? item.type.startsWith('block-') : item.type === type)).length;
  lines.push(`- Open items: ${open.length} (copy replacements: ${count('copy-edit')}; structural changes: ${count('block')}; design notes: ${count('annotation')}). Resolved, listed at the end: ${resolved.length}.`);
  const flagged = open.filter((item) => item.stale || item.orphaned);
  if (flagged.length) lines.push(`- ⚠ ${flagged.length} open item${flagged.length === 1 ? '' : 's'} could not be matched to the current page and ${flagged.length === 1 ? 'is' : 'are'} marked below.`);
  lines.push('', '## How to apply this packet', '');
  lines.push(
    'This packet was made in the SimpleTemp review tool (`review/`), by editing and annotating the real site pages.',
    '',
    '- The site is static: `public/index.html` (the story, route `/`), `public/explorer.html` (`/explorer`) and `public/methods.html` (`/methods`). All editorial prose lives in those HTML files. Every editable element carries a stable `data-id`; find it with a search for `data-id="…"`.',
    '- Text is written in a small notation: `*emphasis*` is `<em>`, `**strong**` is `<strong>`, `[text](href)` is a link, a line break is `<br>`, and other inline tags are written out as HTML.',
    '- `{{name}}` stands for a live value, `<span data-value="name">…</span>`, which figure code fills in. Keep the span and its `data-value`; only its position in the sentence may change. If a replacement drops a `{{name}}` that the original had, remove the span.',
    '- **Exact copy replacements** are to be applied verbatim to the element with that `data-id`. Do not rephrase them.',
    '- **Structural changes** add, remove or move blocks inside a `[data-flow]` container. Give any new block a new, stable, descriptive `data-id`.',
    '- **Design feedback** is the reviewer\'s note on a component (`data-component="…"`, with the file that draws it where known). Use judgement, and say what you did about each. Pin positions are fractions of the component\'s box from its top-left corner. "mobile only" or "tablet only" means the note applies at that width and the desktop layout should stay as it is.',
    '- If the baseline revision above is not an ancestor of the code you are editing, or an item is marked ⚠, check the current text before changing anything.',
    '- When done, reply with the list of feedback ids and what was done for each, so the reviewer can mark them resolved in the tool.',
    '',
  );

  const pages = packet.pages && packet.pages.length ? packet.pages : [];
  const routes = [...new Set([...pages.map((page) => page.route), ...open.map((item) => item.route)])];
  for (const route of routes) {
    const onPage = open.filter((item) => item.route === route);
    if (!onPage.length) continue;
    const page = pages.find((each) => each.route === route);
    lines.push(`## Page: ${page ? page.page : route} (${code(route)}, ${code(page ? page.sourceFile : onPage[0].sourceFile || '')})`, '');
    const sections = [...new Set(onPage.map((item) => item.section || ''))];
    for (const section of sections) {
      const inSection = onPage.filter((item) => (item.section || '') === section);
      lines.push(`### Section: ${section ? code(section) : '(outside any section)'}`, '');
      const groups = [
        ['Exact copy replacements (apply verbatim)', inSection.filter((item) => item.type === 'copy-edit'), copyEditMarkdown],
        ['Structural changes', inSection.filter((item) => item.type.startsWith('block-')), structuralMarkdown],
        ['Design feedback (use judgement)', inSection.filter((item) => item.type === 'annotation'), annotationMarkdown],
      ];
      for (const [title, items, write] of groups) {
        if (!items.length) continue;
        lines.push(`#### ${title}`, '');
        for (const item of items) lines.push(write(item), '');
      }
    }
  }

  if (resolved.length) {
    lines.push('## Resolved (no action needed)', '');
    for (const item of resolved) {
      const what = item.type === 'annotation' ? plainText(item.annotation) : plainText(item.replacement || item.original || '');
      lines.push(`- ${item.id} · ${item.type} · ${code(item.target)} · ${what.length > 80 ? `${what.slice(0, 77)}…` : what}`);
    }
    lines.push('');
  }
  if (!open.length) lines.push('_No open feedback._', '');
  return `${lines.join('\n').trim()}\n`;
}

/* ---------- Import ---------- */

/**
 * Merge a packet exported earlier (from this browser or another) into the
 * state. An item already here (same uid) is replaced only by a newer version
 * of itself. A copy edit, removal or move aimed at an element that already
 * has one here is taken as the same piece of feedback. Everything else is
 * added, under a new feedback id if its own is already in use.
 * Returns { added, updated, unchanged, renumbered, rejected }.
 */
export function mergePacket(state, packet) {
  const report = { added: 0, updated: 0, unchanged: 0, renumbered: [], rejected: 0 };
  if (!packet || packet.schemaVersion !== SCHEMA_VERSION || !Array.isArray(packet.feedback)) {
    throw new Error(`This is not a schema ${SCHEMA_VERSION} review packet.`);
  }
  const TYPES = ['copy-edit', 'block-add', 'block-remove', 'block-move', 'annotation'];
  for (const incoming of packet.feedback) {
    if (!incoming || !TYPES.includes(incoming.type) || !incoming.route || !incoming.target) {
      report.rejected += 1;
      continue;
    }
    const item = { ...incoming };
    delete item.stale;
    delete item.orphaned;
    delete item.check;
    delete item.currentText;
    item.uid = item.uid || makeUid();
    item.status = item.status === 'resolved' ? 'resolved' : 'open';
    item.baselineRevision = item.baselineRevision || packet.baselineRevision;
    item.imported = true;
    const everywhere = [...state.items, ...state.archived];
    const same = everywhere.find((each) => each.uid === item.uid)
      || (item.type !== 'annotation' && state.items.find((each) => each.type === item.type && each.route === item.route && each.target === item.target));
    if (same) {
      if ((item.updatedAt || '') > (same.updatedAt || '')) {
        const { id } = same;
        Object.assign(same, item, { id });
        report.updated += 1;
      } else report.unchanged += 1;
      continue;
    }
    if (!item.id || everywhere.some((each) => each.id === item.id)) {
      state.counter += 1;
      const id = feedbackId(state.counter);
      if (item.id) report.renumbered.push({ from: item.id, to: id });
      item.id = id;
    } else if (feedbackNumber(item.id) > state.counter) state.counter = feedbackNumber(item.id);
    state.items.push(item);
    report.added += 1;
  }
  return report;
}

/** Move finished items out of the way before the next round: resolved ones, and ones the build already shows. */
export function archiveFinished(state) {
  const done = (item) => item.status === 'resolved' || item.check === 'implemented';
  const moved = state.items.filter(done);
  state.archived.push(...moved.map((item) => ({ ...item, archivedAt: new Date().toISOString() })));
  state.items = state.items.filter((item) => !done(item));
  return moved.length;
}
