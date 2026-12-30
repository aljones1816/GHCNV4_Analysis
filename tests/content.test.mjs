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

test('every step of an experiment can be reached, by doing it or by skipping it', () => {
  const page = read('index.html');
  const script = read('js/story.js');
  const attribute = (name) => [...page.matchAll(new RegExp(`data-${name}="([^"]+)"`, 'g'))].map((match) => match[1]);
  const waitedFor = new Set([...attribute('after'), ...attribute('before')]);
  const skippable = new Set(attribute('skip').flatMap((list) => list.split(' ')));
  const discovered = new Set([...script.matchAll(/discover\(([^)]*)\)/g)]
    .flatMap((match) => [...match[1].matchAll(/'([a-z]+-\d)'/g)].map((id) => id[1])));
  assert.ok(waitedFor.size >= 10, 'the story has experiments');
  for (const step of waitedFor) {
    assert.ok(discovered.has(step), `no control in story.js completes the step "${step}"`);
    // The last chart's invitation is a single button, which is its own shortcut.
    if (step !== 'recon-1') assert.ok(skippable.has(step), `no skip button opens the step "${step}"`);
  }
  for (const step of [...skippable, ...discovered]) assert.ok(waitedFor.has(step), `"${step}" is completed but nothing waits for it`);
  for (const list of attribute('do')) {
    for (const selector of list.split(',')) {
      const id = selector.match(/^#([a-z-]+)/);
      if (id) assert.ok(page.includes(`id="${id[1]}"`), `skip presses ${selector}, which is not on the page`);
    }
  }
  // Each invitation's prompt has its text, and each chapter with steps ends on a finding.
  for (const key of ['story.try', 'story.next', 'story.skip', 'story.found']) assert.ok(CONTENT.story[key], key);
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
