// The copy registry against the pages and the data: every key a page asks for exists, every number
// written into prose as a token resolves to a real value, and the names the design kit fixes are present.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { format } from '../public/js/content.js';

const read = (path) => readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));
const contentOf = (name) => Object.fromEntries(Object.entries(json(`content/${name}.json`)).filter(([key]) => !key.startsWith('_')));

const PAGES = {
  'index.html': ['site', 'story'],
  'explore/index.html': ['site', 'explore'],
  'methods/index.html': ['site', 'methods'],
};
const CONTENT = Object.fromEntries(['site', 'story', 'explore', 'methods'].map((name) => [name, contentOf(name)]));
const ALL_KEYS = new Set(Object.values(CONTENT).flatMap((file) => Object.keys(file)));
const TOKEN = /\{\{\s*([^}|]+?)\s*(?:\|\s*([a-z0-9]+)\s*)?\}\}/g;

// What the pages put behind each token scope. `earth` is worked out in public/js/earth.js from temperature.json.
const EARTH_SUMMARY = ['firstYear', 'lastYear', 'updated', 'ghcnVersion', 'hadsstVersion', 'stationsUsed', 'coverageFirst',
  'coverageLast', 'change.raw', 'change.adjusted', 'change.landRaw', 'change.landAdjusted', 'change.oceanRaw', 'change.oceanAdjusted'];
const SCOPES = {
  world: json('data/world/story.json'),
  es: json('data/earth-story.json'),
  manifest: json('data/world/manifest.json'),
};
const walk = (value, path) => path.reduce((at, part) => (at === null || at === undefined ? undefined : at[part]), value);

test('every content key a page names exists in the files that page loads', () => {
  for (const [page, files] of Object.entries(PAGES)) {
    const known = new Set(files.flatMap((name) => Object.keys(CONTENT[name])));
    const html = read(page);
    const asked = [...html.matchAll(/data-copy="([^"]+)"/g)].map((match) => match[1]);
    for (const pairs of html.matchAll(/data-copy-attr="([^"]+)"/g)) {
      asked.push(...pairs[1].split(/\s+/).map((pair) => pair.split(':')[1]));
    }
    assert.ok(asked.length > 10, `${page} names no copy`);
    for (const key of asked) assert.ok(known.has(key), `${page} asks for "${key}", which is not in ${files.join(' or ')}`);
  }
});

test('every content key written out in the page scripts exists', () => {
  for (const file of readdirSync(new URL('../public/js', import.meta.url))) {
    const source = read(`js/${file}`);
    for (const match of source.matchAll(/\b(?:text|render)\((?:[^,()]+,\s*)?'([a-z][\w-]*(?:\.[\w-]+)+)'/g)) {
      assert.ok(ALL_KEYS.has(match[1]), `${file} asks for "${match[1]}", which no content file has`);
    }
  }
});

test('every number written into the prose as a token resolves to a real value', () => {
  let checked = 0;
  for (const [name, file] of Object.entries(CONTENT)) {
    for (const [key, value] of Object.entries(file)) {
      assert.equal(typeof value, 'string', `${name}:${key} is not text`);
      for (const [, path, how] of value.matchAll(TOKEN)) {
        const [scope, ...rest] = path.split('.');
        if (scope === 'earth') {
          assert.ok(EARTH_SUMMARY.includes(rest.join('.')), `${key}: earth.${rest.join('.')} is not a value the page derives`);
        } else if (scope in SCOPES) {
          const found = walk(SCOPES[scope], rest);
          const whole = Array.isArray(found) && (how === 'count' || how === 'list');
          assert.ok(found !== undefined && found !== null && (typeof found !== 'object' || whole), `${key}: ${path} does not resolve to a value`);
          const shown = format(found, how);
          assert.ok(shown && !shown.includes('NaN') && shown !== '\u2014', `${key}: ${path} shows as "${shown}"`);
        } else {
          assert.equal(rest.length, 0, `${key}: unknown data scope "${scope}"`);
        }
        if (how) assert.doesNotThrow(() => format(1, how), `${key}: unknown format "${how}"`);
        checked++;
      }
    }
  }
  assert.ok(checked > 80, `only ${checked} tokens checked`);
});

test('prose does not quote Simple World or Earth results as typed numbers', () => {
  // A temperature difference in running text should come from a token. Fixed design facts (baselines,
  // grid sizes, years) are fine; a typed "0.47 °C" would go stale when the model or the data changes.
  const typed = /[+\u2212-]?\d+\.\d+\s?\u00b0C/;
  for (const name of ['story', 'explore']) {
    for (const [key, value] of Object.entries(CONTENT[name])) {
      assert.equal(typed.test(value.replace(TOKEN, '')), false, `${name}:${key} has a typed temperature: ${value.match(typed)?.[0]}`);
    }
  }
});

test('the story keeps the chapter anchors and component names fixed by the design kit', () => {
  const html = read('index.html');
  for (const anchor of ['begin', 'anomalies', 'homogenization', 'weighting', 'interpolation', 'oceans', 'reconstruction', 'earth']) {
    assert.match(html, new RegExp(`<section[^>]*\\sid="${anchor}"`), `no chapter #${anchor}`);
  }
  for (const target of ['figure.world-intro', 'figure.anomaly', 'figure.homogenization', 'figure.weighting', 'figure.grid-shift',
    'figure.withheld', 'figure.hidden-field', 'figure.ocean', 'figure.reconstruction', 'earth.anomaly', 'earth.network', 'chapter.earth']) {
    assert.ok(html.includes(`data-target="${target}"`), `no component ${target}`);
  }
  assert.ok(read('explore/index.html').includes('data-target="explorer.map"'));
  const order = ['id="anomalies"', 'id="homogenization"', 'id="weighting"', 'id="interpolation"', 'id="oceans"', 'id="reconstruction"', 'id="earth"']
    .map((mark) => html.indexOf(mark));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'chapters are out of order');
});

test('every canvas has a text alternative and every figure says whether its data are simulated or real', () => {
  for (const page of Object.keys(PAGES)) {
    for (const [canvas] of read(page).matchAll(/<canvas[^>]*>/g)) assert.match(canvas, /role="img"/, `${page}: ${canvas}`);
  }
  const story = CONTENT.story;
  for (const [key, value] of Object.entries(story)) {
    if (/^figures\.[\w-]+\.caption$/.test(key) && !key.includes('earth-record')) assert.match(value, /simulated/i, key);
  }
  assert.match(story['figures.earth-record.caption'], /^Real observations/);
  assert.match(story['earth.anomaly.source'], /^Real observations/);
  assert.match(story['earth.network.source'], /^Real station positions/);
});

test('a scene has one authored state for each beat, and no part of the story waits for a task', () => {
  const page = read('index.html');
  const script = read('js/story.js');
  for (const gate of ['data-after', 'data-before', 'data-waiting', 'data-skip', 'class="invite']) {
    assert.ok(!page.includes(gate), `the page still holds text back with ${gate}`);
  }
  for (const key of Object.keys(CONTENT.story)) assert.ok(!/^story\.(try|next|skip|found)/.test(key), `${key} belongs to the old prompts`);
  const scenes = [...page.matchAll(/data-scene="([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(scenes, ['anomaly', 'homogenization', 'weighting', 'withheld']);
  for (const name of scenes) {
    const from = page.indexOf(`data-scene="${name}"`);
    const beats = page.slice(from, page.indexOf('class="scene-stage"', from));
    const count = (mark) => beats.split(mark).length - 1;
    const beatCount = [...beats.matchAll(/class="beat(?: [a-z-]+)*"/g)].length;
    const states = script.match(new RegExp(`const ${name.toUpperCase()}_BEATS = \\[([\\s\\S]*?)\\n\\];`));
    assert.ok(states, `story.js has no states for the ${name} scene`);
    assert.equal(beatCount, states[1].split('\n').filter((line) => /^\s*\{/.test(line)).length, `${name}: beats and states`);
    // Every beat has its sentence and a place for a figure when the scene is laid out inline.
    assert.equal(count('class="beat-text"'), beatCount, `${name}: a beat without text`);
    assert.equal(count('class="beat-frame"'), beatCount, `${name}: a beat without a frame`);
    // Inline, the beats are gathered into events, one figure each; the last one holds the live figure.
    const groups = script.match(new RegExp(`const ${name.toUpperCase()}_GROUPS = \\[([\\s\\S]*?)\\n\\];`));
    assert.ok(groups, `story.js has no inline groups for the ${name} scene`);
    const lasts = [...groups[1].matchAll(/\blast: (\d+)/g)].map((match) => Number(match[1]));
    assert.ok(lasts.length >= 2 && lasts.length < beatCount, `${name}: one figure per event, not one per sentence`);
    assert.deepEqual(lasts, [...lasts].sort((a, b) => a - b), `${name}: groups out of order`);
    assert.equal(lasts.at(-1), beatCount - 1, `${name}: the groups do not reach the last beat`);
  }
  // Controls belong to the live figure only, so a copy made for one event never offers a control that does nothing.
  for (const [control] of page.matchAll(/<(?:button|select|input)[^>]*data-role="[^"]+"[^>]*>/g)) {
    const at = page.indexOf(control);
    const holder = page.lastIndexOf('data-live-only', at);
    assert.ok(holder !== -1 && at - holder < 900, `${control} is not inside a live-only part`);
  }
});

test('the record so far returns after each chapter, and the known climate waits for the last one', () => {
  const page = read('index.html');
  const records = ['anomaly', 'homogenization', 'weighting', 'interpolation', 'ocean'];
  const at = records.map((name) => page.indexOf(`data-target="record.${name}"`));
  for (const [index, name] of records.entries()) assert.ok(at[index] !== -1, `no record panel for ${name}`);
  assert.deepEqual(at, [...at].sort((a, b) => a - b), 'record panels are out of order');
  assert.ok(at.at(-1) < page.indexOf('id="reconstruction"'));

  // Before the last chapter the prose may quote estimates only. The two places that look behind the
  // curtain early say so: the step put into Hilltown, and the pattern put into the alternate runs.
  const early = /^(intro|anomaly|homogenization|weighting|interpolation|oceans|record)\.|^figures\.(anomaly|homogenization|weighting|grid-shift|withheld|field-fill|ocean)\./;
  const allowed = new Set(['homogenization.b5.after']);
  for (const [key, value] of Object.entries(CONTENT.story)) {
    if (!early.test(key) || allowed.has(key)) continue;
    for (const [, path] of value.matchAll(TOKEN)) {
      assert.ok(!/truth|evaluation|metrics|trueStep|ErrorCPerCentury/i.test(path), `${key} quotes the known climate: ${path}`);
    }
  }
  const panels = read('js/story.js').match(/function recordPanels\(\) \{[\s\S]*?\n\}\n/)[0];
  assert.ok(!/\.truth|\.matched/.test(panels), 'a record panel draws the known climate');
});

test('the story returns to its opening question and offers the three weighting patterns', () => {
  const page = read('index.html');
  for (const id of ['answer', 'weight-patterns', 'weight-compare', 'sea-map']) assert.ok(page.includes(`id="${id}"`), `#${id}`);
  for (const target of ['chapter.answer', 'chapter.sea', 'figure.weighting-compare']) assert.ok(page.includes(`data-target="${target}"`), target);
  const patterns = SCOPES.world.weighting.patterns;
  assert.equal(patterns.order.length, 3);
  for (const id of patterns.order) assert.ok(CONTENT.story[`figures.weighting.pattern.${id}`], `label for the ${id} pattern`);
  assert.equal(patterns.canonical, SCOPES.manifest.canonicalScenario);
  assert.match(CONTENT.story['closing.title'], /temperature of a planet/);
});
