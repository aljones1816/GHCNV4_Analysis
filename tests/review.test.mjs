// The review tool's logic, without a browser: the text notation, the order of
// blocks in a flow, the checks against a changed page, and the packets.
// Run with: node --test tests/review.test.mjs

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SCHEMA_VERSION, addItem, archiveFinished, buildMarkdown, buildPacket, checkCopyEdit, classifyViewport, emptyState, feedbackId,
  mergePacket, movedKeys, neighbours, normaliseState, parseInline, parseKey, plainText, rebaseFlow, routeFor, safeHref, serialize,
  structuralChanges, summarise, wordDiff,
} from '../review/shell/core.js';
import { injectAgent, parseArguments, renderShell } from '../review/lib/site.mjs';

/* A stand-in for DOM nodes, enough for serialize(). */
const text = (data) => ({ nodeType: 3, data });
const el = (tagName, attributes = {}, ...children) => ({
  nodeType: 1,
  tagName: tagName.toUpperCase(),
  childNodes: children.map((child) => (typeof child === 'string' ? text(child) : child)),
  attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })),
  getAttribute: (name) => (name in attributes ? attributes[name] : null),
});

test('text is written in the notation', () => {
  const paragraph = el('p', { 'data-id': 'p1' },
    'An ', el('em', {}, 'anomaly'), ' is ', el('strong', {}, 'relative'), ', see ', el('a', { href: 'methods.html' }, 'methods'),
    '. Now ', el('span', { 'data-value': 'reading' }, '12.4 °C'), ' in km', el('sup', {}, '2'), '.');
  assert.equal(serialize(paragraph), 'An *anomaly* is **relative**, see [methods](methods.html). Now {{reading}} in km<sup>2</sup>.');
});

test('the live value is written by name, whatever it shows at the moment', () => {
  const a = el('p', {}, 'Reads ', el('span', { 'data-value': 'reading' }, '12.4'));
  const b = el('p', {}, 'Reads ', el('span', { 'data-value': 'reading' }, '99.9'));
  assert.equal(serialize(a), serialize(b));
});

test('white space, line breaks and the tool\'s own attributes do not count as copy', () => {
  const paragraph = el('p', {}, '  One\n   two ', el('br'), ' three ', el('span', { class: 'kind', contenteditable: 'false', 'data-review-x': '1' }, 'four'), el('div', {}, 'five'));
  assert.equal(serialize(paragraph), 'One two\nthree <span class="kind">four</span>\nfive');
  assert.equal(serialize(el('p', {}, el('span', { 'data-review-ui': '' }, 'marker'), 'Text')), 'Text');
});

test('the notation turns back into the same markup', () => {
  const written = 'An *anomaly* is **relative**, see [methods](methods.html). Now {{reading}} in km<sup>2</sup>.\nNext line.';
  assert.equal(parseInline(written),
    'An <em>anomaly</em> is <strong>relative</strong>, see <a href="methods.html">methods</a>. Now <span data-value="reading"></span> in km<sup>2</sup>.<br>Next line.');
});

test('characters that are not marks stay as typed', () => {
  assert.equal(parseInline('2 * 3 = 6, a < b & c, [not a link], \\*not emphasis\\*'), '2 * 3 = 6, a &lt; b &amp; c, [not a link], *not emphasis*');
  assert.equal(parseInline('{{not a name}}'), '{{not a name}}');
});

test('only harmless markup survives', () => {
  const html = parseInline('<script>alert(1)</script><a href="javascript:x" onclick="y">k</a> [bad](javascript:alert) <span class="k" style="x">s</span><img src="x" onerror="y">');
  assert.equal(html, 'alert(1)<a>k</a> bad <span class="k">s</span>');
  assert.equal(parseInline('<img src=x onerror=y>'), '&lt;img src=x onerror=y&gt;', 'markup the tool cannot read is shown as text, never run');
  assert.equal(safeHref('https://example.org'), true);
  assert.equal(safeHref('methods.html#sources'), true);
  assert.equal(safeHref('data:text/html,x'), false);
});

test('plain text drops the marks', () => {
  assert.equal(plainText('An *anomaly* is [here](x.html), km<sup>2</sup>'), 'An anomaly is here, km2');
});

test('widths are named, files have routes', () => {
  assert.deepEqual([320, 599, 600, 1023, 1024, 1600].map(classifyViewport), ['mobile', 'mobile', 'tablet', 'tablet', 'desktop', 'desktop']);
  assert.deepEqual(['index.html', 'explorer.html', 'methods.html'].map(routeFor), ['/', '/explorer', '/methods']);
});

test('a difference is reported word by word', () => {
  assert.deepEqual(wordDiff('The quick brown fox.', 'The slow brown fox.'), [
    { op: 'same', text: 'The ' }, { op: 'del', text: 'quick' }, { op: 'ins', text: 'slow' }, { op: 'same', text: ' brown fox.' },
  ]);
  assert.deepEqual(wordDiff('same', 'same'), [{ op: 'same', text: 'same' }]);
  assert.deepEqual(wordDiff('', 'new'), [{ op: 'ins', text: 'new' }]);
});

const FLOW = ['text:p1', 'component:figure', 'text:p2', 'text:p3'];

test('the fewest blocks count as moved, and a paragraph rather than a figure', () => {
  assert.deepEqual(movedKeys(FLOW, ['component:figure', 'text:p1', 'text:p2', 'text:p3']), ['text:p1']);
  assert.deepEqual(movedKeys(FLOW, ['text:p1', 'component:figure', 'text:p3', 'text:p2']).length, 1);
  assert.deepEqual(movedKeys(FLOW, ['text:p1', 'added:new', 'component:figure', 'text:p2', 'text:p3']), []);
  assert.deepEqual(neighbours(FLOW, 'text:p2'), { after: 'component:figure', before: 'text:p3' });
  assert.deepEqual(neighbours(FLOW, 'text:p1'), { after: null, before: 'component:figure' });
  assert.deepEqual(parseKey('component:figure'), { kind: 'component', id: 'figure' });
});

test('a flow\'s state is told as additions, removals and moves', () => {
  const changes = structuralChanges({
    original: FLOW,
    order: ['text:p1', 'added:n1', 'added:n2', 'component:figure', 'text:p3', 'text:p2'],
    removed: ['text:p3'],
    added: [{ key: 'added:n1', id: 'n1', text: 'First new.', html: 'First new.', element: 'p' }, { key: 'added:n2', id: 'n2', text: 'Second new.', html: 'Second new.' }],
    texts: { 'text:p3': 'Third.' },
  });
  const by = (type) => changes.filter((change) => change.type === type);
  assert.equal(by('block-add').length, 2);
  assert.deepEqual({ ...by('block-add')[0], replacementHtml: undefined }, {
    type: 'block-add', key: 'added:n1', target: 'n1', element: 'p', replacement: 'First new.', replacementHtml: undefined, after: 'text:p1', before: 'component:figure',
  });
  assert.equal(by('block-add')[1].follows, 'added:n1');
  assert.equal(by('block-add')[1].after, 'text:p1');
  assert.deepEqual(by('block-remove'), [{ type: 'block-remove', key: 'text:p3', target: 'p3', original: 'Third.' }]);
  // With p3 going, p2 still follows the figure: nothing has moved.
  assert.deepEqual(by('block-move'), []);
});

test('a move names where the block went and where it was', () => {
  const [move] = structuralChanges({ original: FLOW, order: ['component:figure', 'text:p1', 'text:p2', 'text:p3'] });
  assert.equal(move.type, 'block-move');
  assert.equal(move.target, 'p1');
  assert.equal(move.after, 'component:figure');
  assert.equal(move.before, 'text:p2');
  assert.equal(move.originalAfter, null);
});

test('structural changes are carried over to a page that has changed', () => {
  const changes = [
    { id: 'a', type: 'block-add', key: 'added:n1', after: 'text:p1', before: 'component:figure' },
    { id: 'b', type: 'block-add', key: 'added:n2', after: 'text:gone', before: 'text:also-gone' },
    { id: 'c', type: 'block-remove', key: 'text:p3' },
    { id: 'd', type: 'block-remove', key: 'text:gone' },
    { id: 'e', type: 'block-move', key: 'text:p2', after: 'text:p1', before: 'component:figure' },
    { id: 'f', type: 'block-move', key: 'text:gone', after: 'text:p1' },
  ];
  const result = rebaseFlow(['text:intro', 'text:p1', 'component:figure', 'text:p2', 'text:p3'], changes);
  assert.deepEqual(result.verdicts, { a: 'rebased', b: 'stale', c: 'rebased', d: 'implemented', e: 'rebased', f: 'orphaned' });
  assert.deepEqual(result.order, ['text:intro', 'text:p1', 'text:p2', 'added:n1', 'component:figure', 'text:p3']);
  assert.deepEqual(result.removed, ['text:p3']);
});

test('a move the page already shows is recognised', () => {
  const result = rebaseFlow(['component:figure', 'text:p1'], [{ id: 'm', type: 'block-move', key: 'text:p1', after: 'component:figure', before: null }]);
  assert.equal(result.verdicts.m, 'implemented');
});

test('a copy edit is checked against the text the page ships with', () => {
  const edit = { original: 'Old text.', replacement: 'New text.' };
  assert.equal(checkCopyEdit(edit, 'Old text.'), 'apply');
  assert.equal(checkCopyEdit(edit, 'New text.'), 'implemented');
  assert.equal(checkCopyEdit(edit, 'Something else.'), 'conflict');
  assert.equal(checkCopyEdit(edit, undefined), 'orphaned');
});

function sampleState() {
  const state = emptyState();
  const base = { route: '/', page: 'story', file: 'index.html', sourceFile: 'public/index.html', baselineRevision: 'abc' };
  addItem(state, { ...base, type: 'copy-edit', section: 'anomalies', target: 'anomalies-p1', targetKind: 'text', element: 'p', original: 'Old {{reading}}.', replacement: 'New {{reading}}.', replacementHtml: 'New <span data-value="reading"></span>.', viewport: 'all', check: 'apply' });
  addItem(state, { ...base, type: 'annotation', section: 'anomalies', target: 'anomaly-stations', targetKind: 'component', targetLabel: 'Three stations', sourceFile: 'public/story/figures/anomaly-stations.js', annotation: 'Taller on phones.', position: { x: 0.25, y: 0.5 }, viewport: 'mobile', viewportWidth: 390, check: 'ok' });
  addItem(state, { ...base, type: 'block-add', key: 'added:n1', section: 'anomalies', flow: 'anomalies-body', target: 'n1', targetKind: 'block', element: 'p', replacement: 'A new paragraph.', after: 'text:anomalies-p1', before: 'component:anomaly-stations', check: 'ok' });
  addItem(state, { ...base, type: 'block-add', key: 'added:n2', section: 'anomalies', flow: 'anomalies-body', target: 'n2', targetKind: 'block', element: 'p', replacement: 'And another.', after: 'text:anomalies-p1', before: 'component:anomaly-stations', follows: 'added:n1', check: 'ok' });
  addItem(state, { ...base, type: 'copy-edit', section: 'opening', target: 'opening-title', targetKind: 'text', original: 'A', replacement: 'B', check: 'conflict', currentText: 'C' });
  addItem(state, { ...base, route: '/methods', page: 'methods', file: 'methods.html', sourceFile: 'public/methods.html', type: 'annotation', target: 'methods', targetKind: 'page', annotation: 'Done already.', viewport: 'all', status: 'resolved' });
  return state;
}
const CONFIG = { revision: 'abc123', dirty: true, builtAt: '2026-01-01T00:00:00.000Z', pages: [{ page: 'story', route: '/', sourceFile: 'public/index.html' }, { page: 'methods', route: '/methods', sourceFile: 'public/methods.html' }] };

test('feedback ids count up and survive being stored', () => {
  const state = sampleState();
  assert.deepEqual(state.items.map((item) => item.id), [1, 2, 3, 4, 5, 6].map(feedbackId));
  assert.equal(feedbackId(7), 'feedback-007');
  const again = normaliseState(JSON.parse(JSON.stringify({ ...state, counter: 0 })));
  assert.equal(again.counter, 6);
  assert.equal(addItem(again, { type: 'annotation' }).id, 'feedback-007');
  assert.deepEqual(normaliseState('nonsense'), emptyState());
});

test('the JSON packet carries what is needed to act on each item', () => {
  const packet = buildPacket(sampleState(), CONFIG, '2026-01-02T00:00:00.000Z');
  assert.equal(packet.schemaVersion, SCHEMA_VERSION);
  assert.equal(packet.baselineRevision, 'abc123');
  assert.equal(packet.baselineDirty, true);
  assert.equal(packet.feedback.length, 6);
  const [edit, note, , second, conflict] = packet.feedback;
  assert.deepEqual(
    { id: edit.id, type: edit.type, route: edit.route, section: edit.section, target: edit.target, original: edit.original, replacement: edit.replacement, stale: edit.stale, orphaned: edit.orphaned, sourceFile: edit.sourceFile },
    { id: 'feedback-001', type: 'copy-edit', route: '/', section: 'anomalies', target: 'anomalies-p1', original: 'Old {{reading}}.', replacement: 'New {{reading}}.', stale: false, orphaned: false, sourceFile: 'public/index.html' },
  );
  assert.deepEqual([note.viewport, note.viewportWidth, note.position, note.annotation], ['mobile', 390, { x: 0.25, y: 0.5 }, 'Taller on phones.']);
  assert.equal(second.followsFeedback, 'feedback-003');
  assert.equal(conflict.stale, true);
  assert.equal('key' in edit || 'file' in edit, false, 'the tool\'s own bookkeeping is not exported');
  assert.deepEqual(packet.summary, summarise(sampleState().items));
});

test('the Markdown packet keeps exact copy apart from design feedback', () => {
  const markdown = buildMarkdown(buildPacket(sampleState(), CONFIG, '2026-01-02T00:00:00.000Z'));
  const at = (words) => {
    const index = markdown.indexOf(words);
    assert.notEqual(index, -1, `missing: ${words}`);
    return index;
  };
  assert.ok(at('## Page: story') < at('### Section: `anomalies`'));
  assert.ok(at('#### Exact copy replacements (apply verbatim)') < at('#### Structural changes'));
  assert.ok(at('#### Structural changes') < at('#### Design feedback (use judgement)'));
  at('> New {{reading}}.');
  at('mobile only (seen at 390px wide)');
  at('pin at x=0.25, y=0.5');
  at('`public/story/figures/anomaly-stations.js`');
  at('directly after the paragraph added by feedback-003');
  at('⚠ **Stale.**');
  at('> C');
  at('## Resolved (no action needed)');
  assert.equal(markdown.includes('## Page: methods'), false, 'a page with only resolved items has no section of its own');
  assert.match(markdown, /Open items: 5 \(copy replacements: 2; structural changes: 2; design notes: 1\)/);
});

test('a packet merges into an empty review and into the one it came from', () => {
  const packet = JSON.parse(JSON.stringify(buildPacket(sampleState(), CONFIG)));
  const empty = emptyState();
  assert.deepEqual(mergePacket(empty, packet), { added: 6, updated: 0, unchanged: 0, renumbered: [], rejected: 0 });
  assert.deepEqual(empty.items.map((item) => item.id), packet.feedback.map((item) => item.id));
  assert.equal(empty.counter, 6);
  assert.equal(empty.items[4].check, undefined, 'verdicts are worked out afresh against the page');
  assert.deepEqual(mergePacket(empty, packet), { added: 0, updated: 0, unchanged: 6, renumbered: [], rejected: 0 });
});

test('merging keeps the newer version, renumbers clashes and refuses what it cannot read', () => {
  const state = sampleState();
  const packet = JSON.parse(JSON.stringify(buildPacket(state, CONFIG)));
  packet.feedback[0].replacement = 'Newer text.';
  packet.feedback[0].updatedAt = '2999-01-01T00:00:00.000Z';
  packet.feedback[1].annotation = 'Older note.';
  packet.feedback[1].updatedAt = '2000-01-01T00:00:00.000Z';
  packet.feedback.push({ id: 'feedback-002', uid: 'someone-else', type: 'annotation', route: '/', target: 'site-nav', targetKind: 'component', annotation: 'From another reviewer.' });
  packet.feedback.push({ id: 'feedback-050', type: 'copy-edit', route: '/', target: 'anomalies-p1', original: 'Old {{reading}}.', replacement: 'Older.', updatedAt: '2000-01-01T00:00:00.000Z' });
  packet.feedback.push({ type: 'unknown', route: '/', target: 'x' }, null);
  const report = mergePacket(state, packet);
  assert.deepEqual({ ...report, renumbered: report.renumbered.length }, { added: 1, updated: 1, unchanged: 6, renumbered: 1, rejected: 2 });
  assert.equal(state.items[0].replacement, 'Newer text.');
  assert.equal(state.items[0].id, 'feedback-001');
  assert.equal(state.items[1].annotation, 'Taller on phones.');
  assert.deepEqual(report.renumbered, [{ from: 'feedback-002', to: 'feedback-007' }]);
  assert.throws(() => mergePacket(state, { schemaVersion: 99, feedback: [] }), /not a schema 1 review packet/);
  assert.throws(() => mergePacket(state, '# Markdown'), /not a schema 1 review packet/);
});

test('finished items are archived, and their ids are not used again', () => {
  const state = sampleState();
  state.items[0].check = 'implemented';
  assert.equal(archiveFinished(state), 2);
  assert.deepEqual(state.archived.map((item) => item.id), ['feedback-001', 'feedback-006']);
  assert.equal(state.items.length, 4);
  assert.equal(addItem(state, { type: 'annotation' }).id, 'feedback-007');
  assert.equal(normaliseState(JSON.parse(JSON.stringify(state))).counter, 7);
});

test('the agent is added to a page with one tag and nothing else', () => {
  const page = '<!DOCTYPE html>\n<html>\n<head>\n<title>x</title>\n</head>\n<body><p>Text</p></body>\n</html>\n';
  const tag = '<script type="module" src="../agent.js" data-review-agent></script>\n';
  assert.equal(injectAgent(page), page.replace('</head>', `${tag}</head>`));
  assert.equal(injectAgent(injectAgent(page)), injectAgent(page));
  assert.ok(injectAgent(page, 2).includes('src="../../../agent.js"'));
  assert.ok(injectAgent('<p>No head</p>').endsWith(`${tag}`));
});

test('the shell is given its configuration safely', () => {
  const html = renderShell({ revision: 'abc', pages: [{ file: 'index.html', title: '</script><b>' }] });
  const json = /<script id="review-config" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1];
  assert.equal(JSON.parse(json).pages[0].title, '</script><b>');
  assert.equal(json.includes('</script>'), false);
});

test('command line options are read', () => {
  assert.deepEqual(parseArguments(['8788', '--site', 'review/fixtures', '--flag']), { _: ['8788'], site: 'review/fixtures', flag: true });
});
