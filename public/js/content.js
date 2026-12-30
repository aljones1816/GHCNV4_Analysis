// The copy registry: every piece of visitor-facing text lives in /content/*.json under a stable key.
// A page element names its key with data-copy="chapter.key"; this module fills it in.
//
// A string may hold:
//   {{path|format}}  a number read from the page's data (see setData) or from the variables a figure passes
//   **text**         emphasis
//   [text](href)     a link (http, https, mailto, a path or an anchor only)
// Nothing in a string is ever parsed as HTML.

const registry = new Map();      // key -> string as written in the content file
const sources = new Map();       // key -> path of the content file it came from
const overrides = new Map();     // key -> replacement, set by the private review tool
const data = {};                 // scope -> object, for {{scope.path}} tokens
const remembered = new WeakMap(); // element -> variables it was last rendered with
const listeners = new Set();

const MINUS = '\u2212';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
  'November', 'December'];

/** Fetch the named content files (without extension) and add their keys to the registry. */
export async function loadContent(...names) {
  const loaded = await Promise.all(names.map(async (name) => {
    const path = `/content/${name}.json`;
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Could not load ${path}: ${response.status}`);
    return [path, await response.json()];
  }));
  for (const [path, entries] of loaded) {
    for (const [key, value] of Object.entries(entries)) {
      if (key.startsWith('_')) continue;       // notes to editors
      registry.set(key, value);
      sources.set(key, `public${path}`);
    }
  }
}

/** Make an object available to {{scope.…}} tokens. */
export function setData(scope, value) {
  data[scope] = value;
}

export function hasData(scope) {
  return scope in data;
}

function lookup(path, vars) {
  const parts = path.split('.');
  let at = vars && parts[0] in vars ? vars : data;
  for (const part of parts) {
    if (at === null || at === undefined) return undefined;
    at = at[part];
  }
  return at;
}

function fixed(value, decimals) {
  const shown = Math.abs(value).toFixed(decimals);
  // A value that rounds to zero carries no sign.
  return (value < 0 && Number(shown) !== 0 ? MINUS : '') + shown;
}

function signed(value, decimals) {
  const shown = Math.abs(value).toFixed(decimals);
  if (Number(shown) === 0) return shown;
  return (value < 0 ? MINUS : '+') + shown;
}

function grouped(value) {
  return Math.round(value).toLocaleString('en-US');
}

/** Format a value for display. Unknown formats are an error in the content file, so they throw. */
export function format(value, how = '') {
  if (value === null || value === undefined || (typeof value === 'number' && !Number.isFinite(value))) return '\u2014';
  if (how === '') return typeof value === 'number' ? String(value) : value;
  const digits = Number(how.slice(-1));
  switch (how) {
    case 'c0': case 'c1': case 'c2': return `${fixed(value, digits)} \u00b0C`;         // a temperature
    case 'd1': case 'd2': case 'd3': return `${signed(value, digits)} \u00b0C`;        // a signed difference
    case 'a1': case 'a2': return `${Math.abs(value).toFixed(digits)} \u00b0C`;          // a size, sign dropped
    case 'n0': case 'n1': case 'n2': case 'n3': return fixed(value, digits);
    case 's1': case 's2': return signed(value, digits);
    case 'pct': return `${Math.round(value * 100)}%`;
    case 'pctrest': return `${Math.round((1 - value) * 100)}%`;
    case 'pct100': return `${Math.round(value)}%`;
    case 'int': return grouped(value);
    case 'km': return `${grouped(value)} km`;
    case 'hash': return String(value).slice(0, 12);
    case 'month': return MONTHS[value - 1];
    case 'lat': return `${Math.abs(value).toFixed(0)}\u00b0 ${value < 0 ? 'S' : 'N'}`;
    case 'list': return value.join(', ');
    case 'count': return String(value.length);
    default: throw new Error(`Unknown format "${how}"`);
  }
}

/** The string for a key as it is now: the review tool's replacement if there is one. */
export function source(key) {
  if (overrides.has(key)) return overrides.get(key);
  if (!registry.has(key)) {
    console.error(`No copy for "${key}"`);
    return `[${key}]`;
  }
  return registry.get(key);
}

function substitute(text, vars) {
  return text.replace(/\{\{\s*([^}|]+?)\s*(?:\|\s*([a-z0-9]+)\s*)?\}\}/g, (_, path, how) => {
    const value = lookup(path, vars);
    if (value === undefined) return '\u2026';     // the data it names has not arrived yet
    return format(value, how);
  });
}

const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
const SAFE_HREF = /^(https?:\/\/|mailto:|\/|#)/;

/** The text for a key with numbers filled in and markup removed: for canvas labels and aria-labels. */
export function text(key, vars) {
  return substitute(source(key), vars).replace(INLINE, (_, strong, label) => strong ?? label);
}

function inlineNodes(line) {
  const nodes = [];
  let last = 0;
  for (const match of line.matchAll(INLINE)) {
    if (match.index > last) nodes.push(document.createTextNode(line.slice(last, match.index)));
    if (match[1] !== undefined) {
      const strong = document.createElement('strong');
      strong.textContent = match[1];
      nodes.push(strong);
    } else if (SAFE_HREF.test(match[3])) {
      const link = document.createElement('a');
      link.href = match[3];
      link.textContent = match[2];
      nodes.push(link);
    } else {
      nodes.push(document.createTextNode(match[2]));
    }
    last = match.index + match[0].length;
  }
  if (last < line.length) nodes.push(document.createTextNode(line.slice(last)));
  return nodes;
}

/** Fill an element with the copy for a key. `vars` supplies values a figure computes for its own tokens. */
export function render(element, key, vars) {
  if (!element) return;
  element.dataset.copy = key;
  if (vars) remembered.set(element, vars);
  const filled = substitute(source(key), vars ?? remembered.get(element));
  const nodes = [];
  filled.split('\n').forEach((line, index) => {
    if (index > 0) nodes.push(document.createElement('br'));
    nodes.push(...inlineNodes(line));
  });
  element.replaceChildren(...nodes);
  element.toggleAttribute('data-copy-edited', overrides.has(key));
}

/** Fill every element that names a key. data-copy-attr="aria-label:key" sets an attribute instead. */
export function applyCopy(root = document) {
  for (const element of root.querySelectorAll('[data-copy]')) render(element, element.dataset.copy);
  for (const element of root.querySelectorAll('[data-copy-attr]')) {
    for (const pair of element.dataset.copyAttr.split(/\s+/)) {
      const [attribute, key] = pair.split(':');
      element.setAttribute(attribute, text(key, remembered.get(element)));
    }
  }
}

/** Call `listener` whenever copy or the data behind its numbers changes, so drawn labels can follow. */
export function onCopyChange(listener) {
  listeners.add(listener);
}

export function refresh() {
  applyCopy();
  for (const listener of listeners) listener();
}

// What the private review tool uses. It never writes anywhere but this page's memory.
export const review = {
  keys: () => [...registry.keys()],
  original: (key) => registry.get(key),
  sourcePath: (key) => sources.get(key),
  current: (key) => source(key),
  setOverride(key, value) {
    if (value === null || value === undefined || value === registry.get(key)) overrides.delete(key);
    else overrides.set(key, value);
    refresh();
  },
  clear() {
    overrides.clear();
    refresh();
  },
};
