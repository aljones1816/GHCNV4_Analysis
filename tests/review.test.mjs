// The private review tool's packet: the export contract, the Markdown, and conflict handling.
// Also checks that the tool stays out of what is deployed.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { markdown, merge, packet, reconcile, validate } from '../review/app/packet.js';

const edit = {
  id: 'fb-1', type: 'copy-edit', route: '/', section: 'begin', target: 'chapter.begin',
  viewport: { mode: 'all', width: 1440, height: 900 }, sourcePath: 'public/content/story.json',
  contentKey: 'hero.title', original: 'How do you take the temperature of a planet?',
  replacement: 'How do you take the temperature of a world?', status: 'open',
};
const note = {
  id: 'fb-2', type: 'annotation', route: '/', section: 'interpolation', target: 'figure.grid-shift',
  viewport: { mode: 'mobile', width: 390, height: 844 }, comment: 'Station marks crowd together.',
  position: { x: 0.38, y: 0.3 }, datum: { station: 'HL' }, status: 'open',
};
const built = () => packet({ baselineRevision: 'abc123', modelVersion: '1.0.0', items: [edit, note], createdAt: '2026-01-02T03:04:05.000Z' });

test('an exported packet meets the contract in the design kit', () => {
  const out = built();
  assert.deepEqual(validate(out), []);
  const schema = JSON.parse(readFileSync(new URL('../review/review-feedback.schema.json', import.meta.url)));
  assert.equal(out.schemaVersion, schema.properties.schemaVersion.const);
  for (const field of schema.required) assert.ok(field in out, field);
  const item = schema.properties.feedback.items;
  for (const each of out.feedback) {
    for (const field of item.required) assert.ok(field in each, `${each.id} lacks ${field}`);
    assert.ok(item.properties.type.enum.includes(each.type));
    assert.ok(item.properties.viewport.properties.mode.enum.includes(each.viewport.mode));
    assert.ok(item.properties.status.enum.includes(each.status));
  }
});

test('a packet carries only the fields of the contract', () => {
  const out = packet({ baselineRevision: 'abc123', items: [{ ...edit, scratch: 'internal', comment: undefined }] });
  assert.equal('scratch' in out.feedback[0], false);
  assert.equal('comment' in out.feedback[0], false);
  assert.equal('modelVersion' in out, false);
});

test('validation names what is wrong', () => {
  assert.ok(validate({ schemaVersion: 2, baselineRevision: 'x', feedback: [] }).some((line) => line.includes('schemaVersion')));
  assert.ok(validate({ schemaVersion: 1, baselineRevision: '', feedback: [] }).some((line) => line.includes('baselineRevision')));
  const broken = structuredClone(built());
  delete broken.feedback[0].replacement;
  broken.feedback[1].position.x = 1.4;
  broken.feedback[1].viewport.mode = 'tablet';
  const problems = validate(broken).join(' ');
  assert.match(problems, /copy edit without original and replacement/);
  assert.match(problems, /position must be x and y between 0 and 1/);
  assert.match(problems, /viewport\.mode/);
  assert.deepEqual(validate('not a packet'), ['The file is not a review packet.']);
});

test('Markdown gives a reader the key, the file, the target, the viewport and the exact text', () => {
  const text = markdown(built());
  for (const needle of ['`abc123`', '`1.0.0`', '## Route `/`', '### Section `begin`', '`hero.title`', '`public/content/story.json`',
    '`figure.grid-shift`', 'mobile (390\u00d7844)', 'x 0.38, y 0.3', '{"station":"HL"}', edit.original, edit.replacement, note.comment]) {
    assert.ok(text.includes(needle), `missing ${needle}`);
  }
  assert.ok(text.indexOf('### Section `begin`') < text.indexOf('### Section `interpolation`'));
});

test('text containing code fences cannot break out of its block', () => {
  const tricky = { ...edit, replacement: 'A line\n```\n# Not a heading\n```` four' };
  const text = markdown(packet({ baselineRevision: 'abc123', items: [tricky] }));
  assert.ok(text.includes('`````text\nA line\n```\n# Not a heading\n```` four\n`````'));
});

test('an edit whose original no longer matches is a conflict and says why', () => {
  const now = new Map([['hero.title', 'A different title']]);
  const [checked] = reconcile([edit], (key) => now.get(key));
  assert.equal(checked.status, 'conflict');
  assert.match(checked.conflict, /text has changed/);
  assert.equal(checked.original, edit.original);
});

test('an edit to a key that no longer exists is a conflict', () => {
  const [checked] = reconcile([edit], () => undefined);
  assert.equal(checked.status, 'conflict');
  assert.match(checked.conflict, /no longer exists/);
});

test('matching edits stay open, comments are left alone, and a conflict that no longer holds reopens', () => {
  const now = (key) => (key === 'hero.title' ? edit.original : undefined);
  assert.deepEqual(reconcile([edit, note], now), [edit, note]);
  const [reopened] = reconcile([{ ...edit, status: 'conflict', conflict: 'The text has changed since this was written.' }], now);
  assert.equal(reopened.status, 'open');
  assert.equal('conflict' in reopened, false);
  const stale = { ...note, status: 'conflict', conflict: 'Target not found on this page.' };
  assert.deepEqual(reconcile([stale], now), [stale]);
});

test('importing replaces an item with the same id and keeps the rest', () => {
  const merged = merge([edit, note], [{ ...note, comment: 'Revised comment.' }, { ...note, id: 'fb-3' }]);
  assert.deepEqual(merged.map((item) => item.id), ['fb-1', 'fb-2', 'fb-3']);
  assert.equal(merged[1].comment, 'Revised comment.');
});

test('the review tool is not part of the deployed site', () => {
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(config, /"directory":\s*"\.\/public"/);
  assert.equal(existsSync(new URL('../public/review', import.meta.url)), false);
  const pages = ['index.html', 'explore/index.html', 'methods/index.html'];
  for (const page of pages) {
    const html = readFileSync(new URL(`../public/${page}`, import.meta.url), 'utf8');
    assert.equal(/\/review\b/.test(html), false, `${page} links to the review tool`);
  }
  for (const file of readdirSync(new URL('../public/js', import.meta.url))) {
    const source = readFileSync(new URL(`../public/js/${file}`, import.meta.url), 'utf8');
    assert.equal(source.includes('/review/'), false, `${file} loads the review tool`);
  }
  const server = readFileSync(new URL('../review/serve.py', import.meta.url), 'utf8');
  assert.match(server, /LOOPBACK = '127\.0\.0\.1'/);
  assert.equal(/do_POST|do_PUT|do_DELETE|open\([^)]*['"]w/.test(server), false);
});
