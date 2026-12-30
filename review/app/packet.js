// The review packet: what is exported, how it reads as Markdown, and how saved feedback is checked
// against the text the site has now. No DOM here, so the same code runs in the tool and in the tests.

export const SCHEMA_VERSION = 1;
export const TYPES = ['copy-edit', 'annotation', 'insert', 'remove', 'reorder'];
export const VIEWPORT_MODES = ['all', 'desktop', 'mobile', 'actual'];
export const STATUSES = ['open', 'resolved', 'conflict'];

const FIELDS = ['id', 'type', 'route', 'section', 'target', 'viewport', 'sourcePath', 'contentKey', 'original',
  'replacement', 'comment', 'position', 'datum', 'status', 'conflict'];

export function newId() {
  const random = Math.random().toString(36).slice(2, 8);
  return `fb-${Date.now().toString(36)}-${random}`;
}

/** The exported packet. Only the fields of the contract leave the tool, in a fixed order. */
export function packet({ baselineRevision, modelVersion, items, createdAt = new Date().toISOString() }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    baselineRevision,
    ...(modelVersion ? { modelVersion } : {}),
    createdAt,
    feedback: items.map((item) => Object.fromEntries(FIELDS.filter((field) => item[field] !== undefined && item[field] !== null)
      .map((field) => [field, item[field]]))),
  };
}

/** Problems with a packet, as sentences. An empty list means it meets the contract. */
export function validate(candidate) {
  const problems = [];
  const isText = (value) => typeof value === 'string';
  if (!candidate || typeof candidate !== 'object') return ['The file is not a review packet.'];
  if (candidate.schemaVersion !== SCHEMA_VERSION) problems.push(`schemaVersion must be ${SCHEMA_VERSION}.`);
  if (!isText(candidate.baselineRevision) || !candidate.baselineRevision) problems.push('baselineRevision is missing.');
  if (!Array.isArray(candidate.feedback)) return [...problems, 'feedback must be a list.'];
  candidate.feedback.forEach((item, index) => {
    const where = `feedback[${index}]`;
    if (!item || typeof item !== 'object') { problems.push(`${where} is not an object.`); return; }
    if (!isText(item.id) || !item.id) problems.push(`${where}.id is missing.`);
    if (!TYPES.includes(item.type)) problems.push(`${where}.type is not one of ${TYPES.join(', ')}.`);
    for (const field of ['route', 'section', 'target']) if (!isText(item[field])) problems.push(`${where}.${field} is missing.`);
    if (!item.viewport || !VIEWPORT_MODES.includes(item.viewport.mode)) problems.push(`${where}.viewport.mode is missing or unknown.`);
    for (const side of ['width', 'height']) {
      const value = item.viewport?.[side];
      if (value !== undefined && !(Number.isInteger(value) && value >= 1)) problems.push(`${where}.viewport.${side} must be a whole number of pixels.`);
    }
    if (item.type === 'copy-edit' && !(isText(item.original) && isText(item.replacement))) problems.push(`${where} is a copy edit without original and replacement.`);
    if (item.type === 'annotation' && !isText(item.comment)) problems.push(`${where} is an annotation without a comment.`);
    if (item.position !== undefined) {
      const inside = (value) => typeof value === 'number' && value >= 0 && value <= 1;
      if (!item.position || !inside(item.position.x) || !inside(item.position.y)) problems.push(`${where}.position must be x and y between 0 and 1.`);
    }
    if (item.status !== undefined && !STATUSES.includes(item.status)) problems.push(`${where}.status is unknown.`);
    if (item.datum !== undefined && (item.datum === null || typeof item.datum !== 'object')) problems.push(`${where}.datum must be an object.`);
  });
  return problems;
}

/**
 * Check saved feedback against the text the site has now.
 * `originalOf(key)` gives the current baseline text for a content key, or undefined if the key is gone.
 * An edit whose recorded original no longer matches is marked as a conflict, with the reason, and is
 * never applied to different text. A conflict that no longer holds goes back to open.
 */
export function reconcile(items, originalOf) {
  return items.map((item) => {
    if (!item.contentKey || item.type === 'annotation') return item;
    const now = originalOf(item.contentKey);
    let reason = null;
    if (now === undefined) reason = `The content key ${item.contentKey} no longer exists.`;
    else if ((item.type === 'copy-edit' || item.type === 'remove') && item.original !== now) {
      reason = 'The text has changed since this was written. The original recorded here is not the current text.';
    }
    if (reason) return { ...item, status: 'conflict', conflict: reason };
    if (item.status === 'conflict' && item.conflict && !item.conflict.startsWith('Target')) {
      const { conflict, ...rest } = item;
      return { ...rest, status: 'open' };
    }
    return item;
  });
}

/** Add imported items to the saved ones. An item with an id already present replaces it. */
export function merge(existing, incoming) {
  const byId = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}

const TITLES = {
  'copy-edit': 'Copy edit', annotation: 'Annotation', insert: 'Insert text', remove: 'Remove text', reorder: 'Move text',
};

function fenced(value) {
  const longest = Math.max(2, ...[...String(value).matchAll(/`+/g)].map((run) => run[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${value}\n${fence}`;
}

const inline = (value) => `\`${String(value).replaceAll('`', "'")}\``;

function viewportText(viewport) {
  const size = viewport.width && viewport.height ? `${viewport.width}\u00d7${viewport.height}` : '';
  if (viewport.mode === 'all') return `all widths${size ? `; written at ${size}` : ''}`;
  return `${viewport.mode}${size ? ` (${size})` : ''}`;
}

/** The packet as Markdown: by route, then chapter, with exact text and stable identifiers. */
export function markdown(source) {
  const lines = ['# SimpleTemp editorial review packet', ''];
  const counts = TYPES.map((type) => [type, source.feedback.filter((item) => item.type === type).length])
    .filter(([, count]) => count).map(([type, count]) => `${count} ${TITLES[type].toLowerCase()}${count === 1 ? '' : 's'}`);
  lines.push(`- Baseline revision: ${inline(source.baselineRevision)}`);
  if (source.modelVersion) lines.push(`- Simple World model version: ${inline(source.modelVersion)}`);
  if (source.createdAt) lines.push(`- Exported: ${source.createdAt}`);
  lines.push(`- Items: ${source.feedback.length}${counts.length ? ` (${counts.join(', ')})` : ''}`);
  lines.push('- Schema: review-feedback.schema.json, version 1', '');
  lines.push('Each item names the content key and source file to change, or the component it is about. Text in',
    'fenced blocks is exact, including spaces and punctuation. Double braces mark numbers filled from the data;',
    'keep them unless the item says otherwise.', '');

  const routes = [...new Set(source.feedback.map((item) => item.route))];
  for (const route of routes) {
    lines.push(`## Route ${inline(route)}`, '');
    const inRoute = source.feedback.filter((item) => item.route === route);
    for (const section of [...new Set(inRoute.map((item) => item.section))]) {
      lines.push(`### Section ${inline(section || 'page')}`, '');
      for (const item of inRoute.filter((each) => each.section === section)) {
        const subject = item.contentKey ?? item.target;
        lines.push(`#### ${TITLES[item.type] ?? item.type}: ${inline(subject)} (${item.status ?? 'open'})`, '');
        lines.push(`- Item: ${inline(item.id)}`);
        lines.push(`- Target: ${inline(item.target)}`);
        if (item.contentKey) lines.push(`- Content key: ${inline(item.contentKey)}`);
        if (item.sourcePath) lines.push(`- Source file: ${inline(item.sourcePath)}`);
        lines.push(`- Viewport: ${viewportText(item.viewport)}`);
        if (item.position) lines.push(`- Pin: x ${item.position.x}, y ${item.position.y}, as fractions of the target's box from its top left`);
        if (item.datum) lines.push(`- Datum: ${inline(JSON.stringify(item.datum))}`);
        if (item.conflict) lines.push(`- Conflict: ${item.conflict}`);
        lines.push('');
        if (item.original !== undefined) lines.push('Original:', '', fenced(item.original), '');
        if (item.replacement !== undefined) lines.push(item.type === 'insert' ? 'Text to insert:' : 'Replacement:', '', fenced(item.replacement), '');
        if (item.comment) lines.push('Comment:', '', fenced(item.comment), '');
      }
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
