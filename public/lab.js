// The Lab: six experiments on the real data. Each changes one analytical
// choice and works the record out again, so the reader can see how much the
// answer depends on it. One experiment is on the bench at a time; the list
// beside it says what each one investigates and which data it uses.
//
// Every experiment is laid out the same way: the question, its settings, what
// the data then shows, the result in numbers, and how to read it.
//
// The first two redo the last step of the method (the area-weighted average of
// the grid boxes) in the browser, from the same yearly grid files the map
// uses. The others use series the pipeline has already computed, because they
// need the stations themselves, which are too many to send to a browser.

import { beforeRounding, createChart, formatNumber, readTheme, svgElement } from './chart.js';
import {
  coverageOf, coveragePercent, outsideAreas, parseRow, percentiles, randomBoxes, regionParts, regionalSeries, seededRandom,
} from './gridmath.js';
import { difference, isNumber, linearTrend, mean, periodMeans, rollingTrends } from './stats.js';

const EN_DASH = '\u2013';
const PLUS_MINUS = '\u00b1';
const DEGREES = '\u00a0°C';
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const GLOBAL_REGION = { combined: 'combined', land: 'global', ocean: 'ocean' };
const KEEP_STEPS = [100, 50, 25, 10, 5, 2, 1];
const DRAWS = 40;
const OMIT = [
  { id: 'arctic', name: 'North of 60°N', phrase: 'everything north of 60°N', area: { south: 60 } },
  { id: 'nmid', name: '30–60°N', phrase: 'the band from 30 to 60°N', area: { south: 30, north: 60 } },
  { id: 'tropics', name: '30°S–30°N', phrase: 'the tropics', area: { south: -30, north: 30 } },
  { id: 'south', name: 'South of 30°S', phrase: 'everything south of 30°S', area: { north: -30 } },
];
const METHODS = [
  { id: 'stations', name: 'Plain mean of every station', short: 'a plain mean of every station', thin: true },
  { id: 'boxes', name: 'One vote per grid box', short: 'one vote per grid box', dash: 'dot' },
  { id: 'area', name: 'Boxes weighted by area', short: 'boxes weighted by area', dash: 'long' },
  { id: 'hemispheres', name: 'Hemispheres averaged separately (this site)', short: 'this site’s method', own: true },
];
const INTERVALS = [[1900, null], [1940, 1975], [1980, null], [1998, 2012]];
const DEFAULT_METHODS = ['stations', 'hemispheres'];

// The experiments in order, with the settings each keeps in the address and
// whether it follows the Surface control above it.
const EXPERIMENTS = [
  { id: 'sampling', keys: ['keep', 'omit', 'seed'], follows: true },
  { id: 'coverage', keys: ['cover'], follows: true },
  { id: 'weighting', keys: ['methods', 'shares'], follows: false },
  { id: 'baseline', keys: ['ref'], follows: true },
  { id: 'interval', keys: ['lfrom', 'lto'], follows: true },
  { id: 'adjustments', keys: [], follows: false },
];
const SURFACE_NOTES = {
  sampling: 'Worked out from yearly averages for each 5° grid box, so totals can differ from the Data page, which works month by month, by a few hundredths of a degree.',
  coverage: 'Worked out from yearly averages for each 5° grid box, so totals can differ from the Data page, which works month by month, by a few hundredths of a degree.',
  weighting: 'Not used by this experiment, which is about the land stations.',
  baseline: 'Choose Land or Ocean. With Land and ocean chosen, this experiment shows the land.',
  interval: 'The same yearly values as the first chart on the Data page.',
  adjustments: 'Not used by this experiment, which shows all three surfaces at once.',
};
const SHAPE = { ratio: 0.46, least: 240, most: 380 };
const SMALL = { ratio: 0.6, least: 160, most: 220 };

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

const signed = (value, decimals = 2) => `${formatNumber(value, decimals, { sign: true })}${DEGREES}`;
const plain = (value, decimals = 2) => `${formatNumber(Math.abs(value), decimals)}${DEGREES}`;
const whole = (value) => Math.round(value).toLocaleString('en-US');

/** A note for the times two figures on show do not subtract to the difference quoted with them. */
function roundingAside(from, to) {
  const sum = beforeRounding(from, to);
  return sum ? ` (before rounding, ${sum})` : '';
}

function listWithAnd(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Root mean square of the differences between two series, over the years both have. */
function typicalGap(a, b) {
  let total = 0;
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    if (!isNumber(a[i]) || !isNumber(b[i])) continue;
    total += (a[i] - b[i]) ** 2;
    count += 1;
  }
  return count ? Math.sqrt(total / count) : null;
}

/** The rise of a fitted line over the whole of the years given, or null without a fit. */
function riseOver(years, values) {
  const fit = linearTrend(years, values);
  return fit ? { fit, rise: fit.slope * (years[years.length - 1] - years[0]) } : null;
}

function legendItem(color, name, style = {}) {
  const key = element('span', { className: style.swatch ? 'legend-swatch' : `legend-key ${style.dash || ''} ${style.thin && !style.dash ? 'thin' : ''}` });
  key.style.setProperty('--key', color);
  return element('span', { className: 'legend-item' }, [key, name]);
}

function simpleTable(columns, rows) {
  return element('table', {}, [
    element('thead', {}, [element('tr', {}, columns.map((textContent) => element('th', { scope: 'col', textContent })))]),
    element('tbody', {}, rows.map(([name, ...cells]) => element('tr', {}, [
      element('th', { scope: 'row', textContent: name }),
      ...cells.map((textContent) => element('td', { textContent })),
    ]))),
  ]);
}

/** A small map of which boxes are in use: one square per box, over the outline of the land. */
function drawBoxes(container, { lat, lon, keep, land, label }, theme) {
  const svg = svgElement('svg', { viewBox: '-180 -90 360 180', role: 'img', 'aria-label': label });
  svgElement('rect', { x: -180, y: -90, width: 360, height: 180, fill: theme.map.sea || theme.page }, svg);
  svgElement('path', { d: land, fill: theme.map.land }, svg);
  const boxes = svgElement('g', { fill: theme.series.raw }, svg);
  for (let i = 0; i < lat.length; i++) {
    if (keep[i]) svgElement('rect', { x: lon[i] - 2.3, y: -lat[i] - 2.3, width: 4.6, height: 4.6 }, boxes);
  }
  svgElement('rect', { x: -180, y: -90, width: 360, height: 180, fill: 'none', stroke: theme.axis, 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke' }, svg);
  container.replaceChildren(svg);
}

export function createLab(root, host) {
  const byId = (id) => root.querySelector(`#${id}`);
  const parts = (id) => {
    const figure = byId(id);
    return (role) => figure.querySelector(`[data-role="${role}"]`);
  };
  const status = byId('lab-status');

  const state = {
    surface: 'combined', keep: 3, omit: new Set(), seed: 1, cover: null, shares: null, reference: '1991-2020', from: 1998, to: 2012,
  };
  const shown = new Set(DEFAULT_METHODS);
  const sections = Object.fromEntries(EXPERIMENTS.map((each) => [each.id, byId(`lab-${each.id}`)]));
  let current = EXPERIMENTS[0].id;
  const grids = {};   // surface -> { lat, lon, weight, fields, parts, all } once loaded, or 'loading' or 'failed'
  let land = null;
  let extra = null;   // lab.json, or 'failed'

  /* ---------- Charts, made once ---------- */

  const chartIn = (figureId, shape = SHAPE) => createChart(parts(figureId)('plot'), { label: '', shape });
  const charts = {
    sampling: chartIn('lab-fig-sampling'),
    coverage: chartIn('lab-fig-coverage'),
    weighting: chartIn('lab-fig-weighting'),
    baseline: chartIn('lab-fig-baseline'),
    interval: chartIn('lab-fig-interval'),
    windows: chartIn('lab-fig-windows', { ratio: 0.34, least: 200, most: 280 }),
  };
  const panelSet = (figureId, count, level) => {
    const holder = parts(figureId)('panels');
    const panels = Array.from({ length: count }, () => {
      const heading = element(level);
      const number = element('p', { className: 'panel-number' });
      const mount = element('div', { className: 'plot' });
      const panel = element('div', { className: 'panel' }, [heading, number, mount]);
      return { panel, heading, number, chart: createChart(mount, { label: '', shape: SMALL }) };
    });
    holder.replaceChildren(...panels.map(({ panel }) => panel));
    return panels;
  };
  const effectPanels = panelSet('lab-fig-effect', 3, 'h3');
  const processingPanels = panelSet('lab-fig-processing', 2, 'h4');

  /* ---------- The parts every experiment has ---------- */

  /** The result of an experiment: a few named figures, then a sentence or two. */
  function setResult(id, facts, text) {
    const holder = byId(`lab-result-${id}`);
    holder.querySelector('[data-role="facts"]').replaceChildren(...facts.filter(Boolean).map(([label, value, note]) => element('div', {}, [
      element('dt', { textContent: label }),
      element('dd', {}, [value, ...(note ? [element('span', { className: 'fact-note', textContent: note })] : [])]),
    ])));
    holder.querySelector('[data-role="text"]').textContent = text;
  }

  /** Which data each experiment is using, said in its own settings. */
  function describeData() {
    const follows = `the unadjusted ${words().name.toLowerCase()} record, chosen under Surface above.`;
    const text = {
      sampling: follows,
      coverage: follows,
      interval: follows,
      weighting: 'the unadjusted land stations. Surface does not change this experiment, which needs stations to count.',
      baseline: {
        land: 'the unadjusted land stations, chosen under Surface above.',
        ocean: 'the sea surface rebuilt from ICOADS, the one ocean record whose anomalies this site works out itself. Its 2° boxes of ocean play the part of stations.',
        combined: 'the unadjusted land stations. Stations and boxes of ocean are recomputed separately, so there is no combined version; choose Ocean under Surface for the sea.',
      }[state.surface],
      adjustments: 'the unadjusted and adjusted records for land, ocean and both, side by side. Surface does not change this experiment.',
    };
    for (const node of root.querySelectorAll('[data-lab-data]')) {
      node.replaceChildren(element('span', { className: 'data-tag', textContent: 'Data used:' }), ` ${text[node.dataset.labData]}`);
    }
  }

  /* ---------- What the page already has ---------- */

  const data = () => host.data();
  const years = () => Array.from({ length: data().last_complete_year - data().first_year + 1 }, (_, i) => data().first_year + i);
  /** Yearly averages of one of the Data page's lines, on the baseline the files use. */
  const annual = (surface, seriesId) => periodMeans(data().monthly[GLOBAL_REGION[surface]][seriesId], years().length, ALL_MONTHS);
  const words = () => host.surfaces[state.surface];

  function loadGrid(which) {
    if (grids[which]) return;
    grids[which] = 'loading';
    Promise.all([host.grid(which), host.land()]).then(([file, outline]) => {
      land = outline.path;
      const fields = file.raw.map(parseRow);
      const regionParts_ = regionParts(file.lat, file.weight, { byHemisphere: true });
      grids[which] = {
        lat: file.lat, lon: file.lon, weight: file.weight, firstYear: file.first_year, fields, parts: regionParts_,
        years: Array.from({ length: fields.length }, (_, i) => file.first_year + i),
        all: regionalSeries(fields, regionParts_),
      };
    }).catch((error) => {
      console.error(error);
      grids[which] = 'failed';
    }).finally(render);
  }

  function loadExtra() {
    if (extra) return;
    extra = 'loading';
    host.labData().then((file) => {
      extra = file;
    }).catch((error) => {
      console.error(error);
      extra = 'failed';
    }).finally(render);
  }

  const grid = () => (typeof grids[state.surface] === 'object' ? grids[state.surface] : null);
  const lab = () => (extra && typeof extra === 'object' ? extra : null);

  /* ---------- 1. Fewer places ---------- */

  function drawSampling(theme) {
    const part = parts('lab-fig-sampling');
    const g = grid();
    if (!g) return;
    const percent = KEEP_STEPS[state.keep];
    const left = OMIT.filter((each) => state.omit.has(each.id));
    const allowed = outsideAreas(g.lat, g.lon, left.map((each) => each.area));
    const allowedCount = allowed.filter(Boolean).length;
    const count = Math.max(1, Math.round((percent / 100) * allowedCount));
    byId('lab-keep-value').textContent = `${percent}%, ${whole(count)} of ${whole(allowedCount)} boxes`;

    // The same boxes in every year, forty times over with different boxes.
    const draws = percent === 100 ? 1 : DRAWS;
    const series = Array.from({ length: draws }, (_, draw) => {
      const keep = percent === 100 ? allowed : randomBoxes(allowed, count, seededRandom(state.seed * 1000 + draw));
      return { keep, values: regionalSeries(g.fields, g.parts, keep) };
    });
    const example = series[0];
    const low = [];
    const high = [];
    g.years.forEach((_, i) => {
      const [p5, p95] = percentiles(series.map((each) => each.values[i]), [5, 95]);
      low.push(p5);
      high.push(p95);
    });

    const everything = [...g.all, ...low, ...high].filter(isNumber);
    const ink = theme.ink;
    const blue = theme.series.raw;
    const exampleName = percent === 100 ? 'Every box that is left' : 'One draw';
    charts.sampling.update({
      label: `Line chart of the global ${words().name.toLowerCase()} average from all grid boxes and from a subset of them.`,
      xs: g.years,
      labels: g.years.map(String),
      domain: [g.years[0], g.years[g.years.length - 1]],
      range: [Math.min(-1.5, ...everything), Math.max(1.5, ...everything)],
      bands: draws > 1 ? [{ color: blue, low, high, opacity: 0.22 }] : [],
      layers: [
        { id: 'draw', color: blue, kind: 'annual', values: example.values },
        { id: 'all', color: ink, kind: 'annual', values: g.all, thin: true },
      ],
      rows: [
        { name: 'Every box', color: ink, values: g.all },
        { name: exampleName, color: blue, values: example.values },
      ],
    }, theme);
    part('legend').replaceChildren(
      legendItem(ink, 'Every box', { thin: true }),
      legendItem(blue, exampleName),
      ...(draws > 1 ? [legendItem(blue, `Middle nine in ten of ${DRAWS} random draws`, { swatch: true })] : []),
    );
    part('caption').textContent = `Unadjusted ${words().name.toLowerCase()}, yearly, in °C from each box’s ${data().station_baseline.join(EN_DASH)} average. `
      + `${draws > 1 ? 'The shading is the spread across the random draws, not an uncertainty range for the record. ' : ''}`
      + 'A year is left blank when either hemisphere has no kept box with data.';

    const map = parts('lab-map-sampling');
    map('subtitle').textContent = `The ${whole(count)} boxes of ${percent === 100 ? 'the record' : 'this draw'}${left.length ? ', with the left-out regions empty' : ''}.`;
    drawBoxes(map('plot'), { lat: g.lat, lon: g.lon, keep: example.keep, land, label: 'Map of the grid boxes kept.' }, theme);

    // What it did to the answer.
    const span = `${g.years[0]}${EN_DASH}${g.years[g.years.length - 1]}`;
    const full = riseOver(g.years, g.all);
    const facts = [['Every box', signed(full.rise)]];
    const sentences = [`Each figure is the change along the ${span} trend.`];
    const rises = series.map((each) => riseOver(g.years, each.values)).filter(Boolean).map((each) => each.rise);
    const complete = series.filter((each) => each.values.filter(isNumber).length >= g.years.length * 0.9);
    if (left.length) {
      const remaining = riseOver(g.years, regionalSeries(g.fields, g.parts, allowed));
      const what = listWithAnd(left.map((each) => each.phrase));
      if (!remaining) {
        sentences.push(`Leaving out ${what} leaves a hemisphere with no data at all, so no global average can be made.`);
      } else {
        const gap = remaining.rise - full.rise;
        facts.push(['Every box outside the left-out regions', signed(remaining.rise)]);
        sentences.push(`Leaving out ${what} gives ${Number(formatNumber(Math.abs(gap), 2)) === 0 ? 'the same change as' : `${plain(gap)} ${gap < 0 ? 'less than' : 'more than'}`} every box${roundingAside(full.rise, remaining.rise)}.`);
      }
    }
    if (draws > 1 && rises.length >= DRAWS / 2) {
      const [p5, p50, p95] = percentiles(rises, [5, 50, 95]);
      const gaps = series.map((each) => typicalGap(each.values, g.all)).filter(isNumber);
      const [gap] = percentiles(gaps, [50]);
      facts.push(
        [`Middle of ${DRAWS} random draws`, signed(p50)],
        ['Middle nine in ten of the draws', `${signed(p5)} to ${signed(p95)}`, 'spread across the simulated samples'],
      );
      sentences.push(`Each draw keeps the same ${whole(count)} randomly chosen boxes in every year. The range is how much the answer varied across these ${DRAWS} simulated samples; it is not a confidence interval for global temperature. `
        + `A single year typically lands ${plain(gap)} from the ${left.length ? 'record made from every box' : 'full record'}.`);
      if (complete.length < draws) {
        sentences.push(`${draws - complete.length} of the ${draws} draws left a hemisphere with no data in more than a tenth of the years.`);
      }
    } else if (draws > 1) {
      sentences.push(`With only ${whole(count)} boxes, most draws leave a hemisphere empty in the early years, and no trend over ${span} can be fitted.`);
    } else if (!left.length) {
      sentences.push('Move the slider to keep fewer boxes, or leave out a region.');
    }
    setResult('sampling', facts, sentences.join(' '));
  }

  /* ---------- 2. Missing observations ---------- */

  function drawCoverage(theme) {
    const part = parts('lab-fig-coverage');
    const g = grid();
    if (!g) return;
    const last = g.years[g.years.length - 1];
    const slider = byId('lab-mask-year');
    slider.min = g.years[0];
    slider.max = last;
    if (state.cover === null || state.cover < g.years[0] || state.cover > last) state.cover = g.years[0];
    slider.value = state.cover;
    byId('lab-mask-year-value').textContent = state.cover;

    const field = g.fields[state.cover - g.firstYear];
    const keep = coverageOf(field);
    const masked = regionalSeries(g.fields, g.parts, keep);
    // The test is fair where the world was well observed, so it is read from 1950 on.
    const start = Math.max(0, 1950 - g.firstYear);
    const shownYears = g.years.slice(start);
    const all = g.all.slice(start);
    const thinned = masked.slice(start);
    const ink = theme.ink;
    const blue = theme.series.raw;
    charts.coverage.update({
      label: `Line chart of the global ${words().name.toLowerCase()} average with all boxes and with only the boxes that had data in ${state.cover}.`,
      xs: shownYears,
      labels: shownYears.map(String),
      domain: [shownYears[0], last],
      layers: [
        { id: 'masked', color: blue, kind: 'annual', values: thinned },
        { id: 'all', color: ink, kind: 'annual', values: all, thin: true },
      ],
      rows: [
        { name: 'Every box', color: ink, values: all },
        { name: `Only boxes with data in ${state.cover}`, color: blue, values: thinned },
        { name: 'Difference', color: theme.secondary, values: difference(thinned, all), mark: false },
      ],
    }, theme);
    part('legend').replaceChildren(
      legendItem(ink, 'Every box', { thin: true }),
      legendItem(blue, `Only boxes with data in ${state.cover}`),
    );
    part('caption').textContent = `Unadjusted ${words().name.toLowerCase()}, yearly, ${shownYears[0]}${EN_DASH}${last}, in °C from each box’s ${data().station_baseline.join(EN_DASH)} average.`;

    const boxCount = keep.filter(Boolean).length;
    const percent = coveragePercent(field, g.parts);
    const map = parts('lab-map-coverage');
    map('subtitle').textContent = `Boxes with a yearly value in ${state.cover}.`;
    drawBoxes(map('plot'), { lat: g.lat, lon: g.lon, keep, land, label: `Map of the grid boxes with data in ${state.cover}.` }, theme);

    const full = riseOver(shownYears, all);
    const sparse = riseOver(shownYears, thinned);
    const span = `${shownYears[0]}${EN_DASH}${last}`;
    const opening = `In ${state.cover}, ${whole(boxCount)} of ${whole(keep.length)} ${words().boxes} had a yearly value.`;
    setResult('coverage', [
      [`Every box, ${span}`, signed(full.rise)],
      sparse ? [`Only boxes with data in ${state.cover}`, signed(sparse.rise)] : null,
      [`Share of the ${words().area} area with data in ${state.cover}`, `${formatNumber(percent, 0)}%`],
    ], sparse
      ? `${opening} Seen only through those boxes, the change along the ${span} trend moves by ${signed(sparse.rise - full.rise)}${roundingAside(full.rise, sparse.rise)}, and a single year typically differs by ${plain(typicalGap(thinned, all))}. The comparison starts in ${shownYears[0]}, when the full record is well enough observed to stand for the truth.`
      : `${opening} That leaves a hemisphere with no data, so no global average can be made from it.`);
  }

  /* ---------- 3. Geographic weighting ---------- */

  function drawWeighting(theme) {
    const part = parts('lab-fig-weighting');
    const file = lab();
    if (!file) return;
    const span = Array.from({ length: file.years }, (_, i) => file.first_year + i);
    const colorOf = (method) => (method.own ? theme.series.raw : theme.ink);
    const lines = METHODS.filter((method) => shown.has(method.id));

    charts.weighting.update({
      label: 'Line chart of the global land average worked out in four ways from the same station anomalies.',
      xs: span,
      labels: span.map(String),
      domain: [span[0], span[span.length - 1]],
      layers: lines.map((method) => ({ id: method.id, color: colorOf(method), kind: 'annual', values: file.weighting[method.id], thin: method.thin, dash: method.dash })),
      rows: lines.map((method) => ({ name: method.name, color: colorOf(method), dash: method.dash, values: file.weighting[method.id] })),
    }, theme);

    part('legend').replaceChildren(...lines.map((method) => legendItem(colorOf(method), method.name, method)));
    for (const box of byId('lab-methods').querySelectorAll('input')) box.checked = shown.has(box.value);

    const own = file.weighting.hemispheres;
    const results = Object.fromEntries(METHODS.map((method) => [method.id, riseOver(span, file.weighting[method.id])]));
    const period = `${span[0]}${EN_DASH}${span[span.length - 1]}`;
    part('table').replaceChildren(simpleTable(
      ['Method', `Change along the trend, ${period}`, 'Trend per decade', 'Typical difference from this site’s method in one year'],
      METHODS.map((method) => [
        method.name,
        signed(results[method.id].rise),
        `${formatNumber(results[method.id].fit.perDecade, 2, { sign: true })}${DEGREES}`,
        method.own ? EN_DASH : plain(typicalGap(file.weighting[method.id], own)),
      ]),
    ));

    // Where the stations are, year by year, against where the land is.
    const shares = parts('lab-fig-shares');
    const slider = byId('lab-share-year');
    const last = span[span.length - 1];
    slider.min = span[0];
    slider.max = last;
    if (state.shares === null || state.shares < span[0] || state.shares > last) state.shares = last;
    slider.value = state.shares;
    byId('lab-share-year-value').textContent = state.shares;
    const stations = file.bands.stations[state.shares - file.first_year];
    shares('subtitle').textContent = `Share of the stations reporting in ${state.shares}, and share of the world’s land, in each band of latitude.`;
    const bar = (value, color, label) => {
      const fill = element('span', { className: 'bar-fill' });
      fill.style.setProperty('--key', color);
      fill.style.width = `${(value * 0.72).toFixed(1)}%`;
      return element('div', { className: 'bar' }, [fill, element('span', { textContent: `${formatNumber(value, 0)}% ${label}` })]);
    };
    const order = file.bands.names.map((_, i) => i).reverse();
    shares('bars').replaceChildren(...order.map((i) => element('div', { className: 'bar-row' }, [
      element('span', { className: 'bar-name', textContent: file.bands.names[i] }),
      element('div', { className: 'bar-pair' }, [
        bar(stations[i], theme.ink, 'of stations'),
        bar(file.bands.land_area[i], theme.axis, 'of land'),
      ]),
    ])));

    const busiest = stations.indexOf(Math.max(...stations));
    const spread = results.stations.rise - results.hemispheres.rise;
    setResult('weighting', METHODS.map((method) => [method.own ? 'Hemispheres averaged separately' : method.name, signed(results[method.id].rise), method.own ? 'this site’s method' : null]),
      `Each figure is the change along the ${period} trend for the land. A plain mean of every station gives ${plain(spread)} ${spread < 0 ? 'less' : 'more'} than this site’s method${roundingAside(results.hemispheres.rise, results.stations.rise)}. `
      + `In ${state.shares}, ${formatNumber(stations[busiest], 0)}% of the stations were in the band ${file.bands.names[busiest]}, which holds ${formatNumber(file.bands.land_area[busiest], 0)}% of the land.`);
  }

  /* ---------- 4. Baseline ---------- */

  function drawBaseline(theme) {
    const part = parts('lab-fig-baseline');
    const file = lab();
    if (!file) return;
    const kind = state.surface === 'ocean' ? 'ocean' : 'land';
    const entries = file.baselines[kind];
    const key = (entry) => entry.baseline.join('-');
    const label = (entry) => entry.baseline.join(EN_DASH);
    const select = byId('lab-reference');
    if (select.options.length === 0) {
      select.replaceChildren(...entries.map((entry) => element('option', { value: key(entry), textContent: label(entry) })));
    }
    if (!entries.some((entry) => key(entry) === state.reference)) state.reference = '1991-2020';
    select.value = state.reference;

    const things = kind === 'ocean' ? 'boxes of ocean' : 'stations';

    const span = Array.from({ length: file.years }, (_, i) => file.first_year + i);
    const home = entries.find((entry) => key(entry) === data().station_baseline.join('-'));
    const chosen = entries.find((entry) => key(entry) === state.reference);
    const [from, to] = chosen.baseline;
    const offset = mean(home.series.slice(from - file.first_year, to - file.first_year + 1));
    const shifted = home.series.map((value) => (isNumber(value) ? value - offset : null));
    const same = chosen === home;
    const ink = theme.ink;
    const blue = theme.series.raw;
    const lines = [
      { id: 'home', name: `Measured from ${label(home)}`, color: ink, thin: true, values: home.series, entry: home },
      ...(same ? [] : [
        { id: 'shifted', name: `Shifted to ${label(chosen)}`, color: blue, dash: 'short', values: shifted, entry: home },
        { id: 'recomputed', name: `Recomputed from ${label(chosen)}`, color: blue, values: chosen.series, entry: chosen },
      ]),
    ];
    charts.baseline.update({
      label: 'Line chart of one record measured from two reference periods, by shifting and by recomputing.',
      xs: span,
      labels: span.map(String),
      domain: [span[0], span[span.length - 1]],
      spans: same ? [] : [{ from, to, label: 'Reference period' }],
      layers: lines.map((line) => ({ id: line.id, color: line.color, kind: 'annual', values: line.values, thin: line.thin, dash: line.dash })),
      rows: lines.map((line) => ({ name: line.name, color: line.color, dash: line.dash, values: line.values })),
    }, theme);
    part('legend').replaceChildren(...lines.map((line) => legendItem(line.color, line.name, line)));

    const period = `${span[0]}${EN_DASH}${span[span.length - 1]}`;
    const results = lines.map((line) => riseOver(span, line.values));
    part('table').replaceChildren(simpleTable(
      ['Record', `${things[0].toUpperCase()}${things.slice(1)} used`, `Average over ${label(chosen)}`, `Change along the trend, ${period}`],
      lines.map((line, i) => [
        line.name,
        whole(line.entry.stations),
        signed(mean(line.values.slice(from - file.first_year, to - file.first_year + 1))),
        signed(results[i].rise),
      ]),
    ));

    const capital = `${things[0].toUpperCase()}${things.slice(1)}`;
    if (same) {
      setResult('baseline', [[`Measured from ${label(home)}`, signed(results[0].rise)], [`${capital} used`, whole(home.stations)]],
        `This is the reference period the site uses. The figure is the change along the ${period} trend. Choose another period to compare.`);
      return;
    }
    let widest = 0;
    let widestYear = span[0];
    shifted.forEach((value, i) => {
      const gap = isNumber(value) && isNumber(chosen.series[i]) ? Math.abs(chosen.series[i] - value) : 0;
      if (gap > widest) {
        widest = gap;
        widestYear = span[i];
      }
    });
    const moved = results[2].rise - results[0].rise;
    setResult('baseline', [
      [`Measured from ${label(home)}`, signed(results[0].rise), `${whole(home.stations)} ${things}`],
      [`Shifted to ${label(chosen)}`, signed(results[1].rise), 'the same record, moved'],
      [`Recomputed from ${label(chosen)}`, signed(results[2].rise), `${whole(chosen.stations)} ${things}`],
    ], `Each figure is the change along the ${period} trend. Shifting to ${label(chosen)} ${offset > 0 ? 'lowers' : 'raises'} every value by ${plain(offset)} and leaves the trend as it was. `
      + `Recomputing changes which ${things} qualify and moves the result by ${Number(formatNumber(Math.abs(moved), 2)) === 0 ? 'less than 0.01' + DEGREES : signed(moved)}${roundingAside(results[0].rise, results[2].rise)}. `
      + `The shifted and recomputed lines are furthest apart in ${widestYear}, by ${plain(widest)}.`);
  }

  /* ---------- 5. Time interval ---------- */

  function drawInterval(theme) {
    const part = parts('lab-fig-interval');
    const span = years();
    const first = span[0];
    const last = span[span.length - 1];
    const values = annual(state.surface, 'raw');
    for (const [id, value] of [['lab-from', state.from], ['lab-to', state.to]]) {
      const slider = byId(id);
      slider.min = first;
      slider.max = last;
      slider.value = value;
      byId(`${id}-value`).textContent = value;
    }
    for (const button of byId('lab-interval-presets').querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.from) === state.from && Number(button.dataset.to || last) === state.to));
    }

    const length = state.to - state.from + 1;
    const start = state.from - first;
    const stretch = span.slice(start, start + length);
    const fit = linearTrend(stretch, values.slice(start, start + length));
    const ink = theme.ink;
    const blue = theme.series.raw;
    const inside = (year) => year >= state.from && year <= state.to;
    const fitted = span.map((year) => (fit && inside(year) ? fit.at(year) : null));
    // The ± on the slope, drawn as the fan of lines it allows through the middle of the stretch.
    const middle = (state.from + state.to) / 2;
    const reach = (year) => (isNumber(fit?.interval) ? (fit.interval / 10) * Math.abs(year - middle) : 0);
    charts.interval.update({
      label: `Line chart of the unadjusted global ${words().name.toLowerCase()} record with a trend fitted to ${state.from} to ${state.to}.`,
      xs: span,
      labels: span.map(String),
      domain: [first, last],
      spans: [{ from: state.from, to: state.to }],
      bands: fit ? [{
        color: blue, opacity: 0.25,
        low: span.map((year, i) => (inside(year) ? fitted[i] - reach(year) : null)),
        high: span.map((year, i) => (inside(year) ? fitted[i] + reach(year) : null)),
      }] : [],
      layers: [
        { id: 'values', color: ink, kind: 'annual', values, thin: true },
        { id: 'fit', color: blue, kind: 'smooth', values: fitted },
      ],
      rows: [
        { name: 'Unadjusted', color: ink, values },
        { name: 'Fitted trend', color: blue, values: fitted },
      ],
    }, theme);
    part('legend').replaceChildren(
      legendItem(ink, `Unadjusted, global ${words().name.toLowerCase()}`, { thin: true }),
      legendItem(blue, `Trend fitted to ${state.from}${EN_DASH}${state.to}`),
      legendItem(blue, `Slopes within its ${PLUS_MINUS}`, { swatch: true }),
    );

    // Every stretch of the same length.
    const windows = parts('lab-fig-windows');
    const runs = rollingTrends(span, values, length);
    const figure = byId('lab-fig-windows');
    figure.hidden = runs.length < 3;
    const perDecade = (value) => `${formatNumber(value, 2, { sign: true })}${DEGREES} per decade`;
    if (runs.length >= 3) {
      windows('title').textContent = `Trend of every ${length}-year stretch`;
      windows('subtitle').textContent = `Each point is the trend of the ${length} years that start in that year, in °C per decade. The shading is its ${PLUS_MINUS}; the dot is your stretch.`;
      const starts = runs.map((run) => run.start);
      const mine = runs.find((run) => run.start === state.from);
      charts.windows.update({
        label: `Line chart of the trend of every ${length}-year stretch in the record, by its first year.`,
        xs: starts,
        labels: runs.map((run) => `${run.start}${EN_DASH}${run.end}`),
        domain: [starts[0], Math.max(starts[starts.length - 1], starts[0] + 1)],
        bands: [{
          color: ink, opacity: 0.1,
          low: runs.map((run) => (isNumber(run.interval) ? run.perDecade - run.interval : null)),
          high: runs.map((run) => (isNumber(run.interval) ? run.perDecade + run.interval : null)),
        }],
        layers: [{ id: 'trend', color: ink, kind: 'annual', values: runs.map((run) => run.perDecade) }],
        rows: [{ name: 'Trend', color: ink, values: runs.map((run) => run.perDecade), format: perDecade }],
        marks: mine ? [{ x: mine.start, y: mine.perDecade, color: blue }] : [],
        format: perDecade,
      }, theme);
    }

    const facts = [];
    const sentences = [];
    const rate = (value) => formatNumber(value, 2, { sign: true });
    if (fit) {
      const range = isNumber(fit.interval) ? ` ${PLUS_MINUS} ${formatNumber(fit.interval, 2)}` : '';
      facts.push([`Trend, ${state.from}${EN_DASH}${state.to}`, `${rate(fit.perDecade)}${range}${DEGREES}`, `per decade, over ${length} years`]);
      if (isNumber(fit.interval)) {
        sentences.push(fit.interval >= Math.abs(fit.perDecade)
          ? `The ${PLUS_MINUS} is as large as the trend, so this stretch on its own cannot tell a rise from a fall.`
          : `The trend is ${formatNumber(Math.abs(fit.perDecade) / fit.interval, 1)} times its ${PLUS_MINUS}.`);
      }
    }
    if (runs.length >= 3) {
      const all = runs.map((run) => run.perDecade);
      const below = all.filter((value) => value < fit.perDecade).length;
      facts.push(
        [`Every ${length}-year stretch in the record`, `${rate(Math.min(...all))} to ${rate(Math.max(...all))}${DEGREES}`, `per decade, ${runs.length} stretches`],
        ['Stretches with a lower trend than this one', `${below} of ${runs.length}`],
      );
      sentences.push(`The ${PLUS_MINUS} covers how well a straight line fits these years, allowing for one year resembling the next. It does not cover coverage, measurement or method.`);
    } else {
      sentences.push('This is nearly the whole record, so there are no other stretches of the same length to set it against.');
    }
    setResult('interval', facts, sentences.join(' '));
  }

  /* ---------- 6. Adjustments ---------- */

  function drawAdjustments(theme) {
    const span = years();
    const last = span[span.length - 1];
    const starts = span.filter((year) => last - year >= 29);
    const order = ['land', 'ocean', 'combined'];
    const effect = {};
    for (const surface of order) {
      const raw = annual(surface, 'raw');
      const adjusted = annual(surface, 'adjusted');
      effect[surface] = starts.map((year) => {
        const from = year - span[0];
        const a = riseOver(span.slice(from), adjusted.slice(from));
        const b = riseOver(span.slice(from), raw.slice(from));
        return a && b ? a.rise - b.rise : null;
      });
    }
    const reach = Math.max(0.2, ...order.flatMap((surface) => effect[surface].filter(isNumber).map(Math.abs))) * 1.1;
    const at = (surface, year) => effect[surface][year - starts[0]];
    const recent = starts.includes(1980) ? 1980 : starts[starts.length - 1];
    effectPanels.forEach((panel, i) => {
      const surface = order[i];
      panel.heading.textContent = host.surfaces[surface].name;
      panel.number.replaceChildren(
        `From ${starts[0]}: `, element('strong', { textContent: signed(at(surface, starts[0])) }),
        `; from ${recent}: `, element('strong', { textContent: signed(at(surface, recent)) }),
      );
      panel.chart.update({
        label: `Line chart of the effect of the adjustments on the ${host.surfaces[surface].name.toLowerCase()} trend, by the year the trend starts.`,
        xs: starts,
        labels: starts.map((year) => `${year}${EN_DASH}${last}`),
        domain: [starts[0], starts[starts.length - 1]],
        range: [-reach, reach],
        layers: [{ id: 'effect', color: theme.ink, kind: 'annual', values: effect[surface] }],
        rows: [{ name: 'Adjusted minus unadjusted', color: theme.ink, values: effect[surface] }],
      }, theme);
    });
    const part = parts('lab-fig-effect');
    part('subtitle').textContent = `Adjusted minus unadjusted: the change along a trend that runs from each start year to ${last}, in °C. Above zero the adjustments add warming; below, they remove it. Trends shorter than 30 years are left out, and the panels share one scale.`;
    const picked = [1900, 1920, 1940, 1950, 1960, 1970, 1980, 1990].filter((year) => starts.includes(year));
    part('table').replaceChildren(simpleTable(
      ['Trend starts in', ...order.map((surface) => host.surfaces[surface].name)],
      picked.map((year) => [String(year), ...order.map((surface) => signed(at(surface, year)))]),
    ));

    // At sea, two differences side by side: one that is the adjustments, one that is not.
    const rawSea = annual('ocean', 'raw');
    const pairs = [
      {
        heading: 'The adjustments',
        what: 'HadSST4 adjusted minus HadSST4 unadjusted, on the same box-months',
        values: difference(annual('ocean', 'adjusted'), rawSea),
      },
      {
        heading: 'Everything else',
        what: 'This site’s ICOADS reconstruction minus HadSST4 unadjusted: no adjustments in either',
        values: difference(annual('ocean', 'recon'), rawSea),
      },
    ];
    const seaReach = Math.max(0.2, ...pairs.flatMap((pair) => pair.values.filter(isNumber).map(Math.abs))) * 1.1;
    const seaEffect = pairs.map((pair) => riseOver(span, pair.values).rise);
    processingPanels.forEach((panel, i) => {
      panel.heading.textContent = pairs[i].heading;
      panel.number.replaceChildren(
        `${pairs[i].what}. Effect on the ${span[0]}${EN_DASH}${last} trend: `, element('strong', { textContent: signed(seaEffect[i]) }),
      );
      panel.chart.update({
        label: `Line chart of ${pairs[i].what}.`,
        xs: span,
        labels: span.map(String),
        domain: [span[0], last],
        range: [-seaReach, seaReach],
        layers: [{ id: 'difference', color: theme.ink, kind: 'annual', values: pairs[i].values }],
        rows: [{ name: 'Difference', color: theme.ink, values: pairs[i].values }],
      }, theme);
    });
    parts('lab-fig-processing')('subtitle').textContent = `Global ocean, yearly differences in °C, ${span[0]}${EN_DASH}${last}, on one scale.`;

    const ratio = Math.abs(seaEffect[1]) / Math.max(1e-9, Math.abs(seaEffect[0]));
    setResult('adjustments', order.map((surface) => [
      `${host.surfaces[surface].name}, from ${starts[0]}`, signed(at(surface, starts[0])), `from ${recent}: ${signed(at(surface, recent))}`,
    ]), `Each figure is adjusted minus unadjusted, for the change along a trend from that year to ${last}. `
      + `Swapping the source and processing of the unadjusted sea surface, with no adjustments involved, moves the ${span[0]}${EN_DASH}${last} ocean trend by ${signed(seaEffect[1])}`
      + `${ratio < 0.34 ? ', small beside the adjustments' : ', which is not small beside the adjustments'}. `
      // The same figure the Data page quotes, from the check the pipeline runs before it publishes.
      + `In a single year the two unadjusted versions typically differ by ${plain(data().validation.ocean.all_boxes.rms)}.`);
  }

  /* ---------- Controls ---------- */

  const remember = (key, value, fallback) => host.params.set(key, value, fallback);
  const draw = {
    sampling: drawSampling, coverage: drawCoverage, weighting: drawWeighting, baseline: drawBaseline, interval: drawInterval, adjustments: drawAdjustments,
  };
  /** Whether the data an experiment draws from has arrived. */
  const ready = (id) => (id === 'sampling' || id === 'coverage' ? Boolean(grid()) : id === 'weighting' || id === 'baseline' ? Boolean(lab()) : true);
  const redraw = (id) => {
    if (id === current && data() && ready(id)) draw[id](readTheme());
  };
  const rememberMethods = () => remember('methods', METHODS.filter((method) => shown.has(method.id)).map((method) => method.id).join(',') || 'none', DEFAULT_METHODS.join(','));

  function setUp() {
    for (const button of root.querySelectorAll('[data-lab-surface]')) {
      button.addEventListener('click', () => {
        state.surface = button.dataset.labSurface;
        remember('lsurf', state.surface, 'combined');
        byId('lab-reference').replaceChildren();
        render();
      });
    }
    byId('lab-controls').addEventListener('submit', (event) => event.preventDefault());

    byId('lab-omit').replaceChildren(...OMIT.map((each) => {
      const box = element('input', { type: 'checkbox', value: each.id });
      box.addEventListener('change', () => {
        if (box.checked) state.omit.add(each.id);
        else state.omit.delete(each.id);
        remember('omit', OMIT.filter((one) => state.omit.has(one.id)).map((one) => one.id).join(','), '');
        redraw('sampling');
      });
      return element('label', { className: 'check' }, [box, ` ${each.name}`]);
    }));
    byId('lab-keep').addEventListener('input', (event) => {
      state.keep = Number(event.target.value);
      remember('keep', KEEP_STEPS[state.keep], KEEP_STEPS[3]);
      redraw('sampling');
    });
    byId('lab-redraw').addEventListener('click', () => {
      state.seed += 1;
      remember('seed', state.seed, 1);
      redraw('sampling');
    });
    byId('lab-mask-year').addEventListener('input', (event) => {
      state.cover = Number(event.target.value);
      remember('cover', state.cover, data().first_year);
      redraw('coverage');
    });
    byId('lab-methods').replaceChildren(...METHODS.map((method) => {
      const box = element('input', { type: 'checkbox', value: method.id });
      box.addEventListener('change', () => {
        if (box.checked) shown.add(method.id);
        else shown.delete(method.id);
        rememberMethods();
        redraw('weighting');
      });
      return element('label', { className: 'check' }, [box, ` ${method.name}`]);
    }));
    byId('lab-share-year').addEventListener('input', (event) => {
      state.shares = Number(event.target.value);
      remember('shares', state.shares, data().last_complete_year);
      redraw('weighting');
    });
    byId('lab-reference').addEventListener('change', (event) => {
      state.reference = event.target.value;
      remember('ref', state.reference, '1991-2020');
      redraw('baseline');
    });

    const setInterval_ = (from, to) => {
      state.from = from;
      state.to = to;
      remember('lfrom', from, 1998);
      remember('lto', to, 2012);
      redraw('interval');
    };
    // A trend needs a few years to be fitted to: the two ends push each other to keep five.
    byId('lab-from').addEventListener('input', (event) => {
      const from = Math.min(Number(event.target.value), data().last_complete_year - 4);
      setInterval_(from, Math.max(state.to, from + 4));
    });
    byId('lab-to').addEventListener('input', (event) => {
      const to = Math.max(Number(event.target.value), data().first_year + 4);
      setInterval_(Math.min(state.from, to - 4), to);
    });

    // Each experiment can be put back as it started, and linked to as it stands.
    for (const button of root.querySelectorAll('[data-lab-reset]')) {
      button.addEventListener('click', () => {
        const experiment = EXPERIMENTS.find((each) => each.id === button.dataset.labReset);
        for (const key of experiment.keys) host.params.set(key, '', '');
        readSettings();
        redraw(experiment.id);
      });
    }
    for (const button of root.querySelectorAll('[data-lab-copy]')) {
      const words_ = button.textContent;
      button.addEventListener('click', async () => {
        let done = false;
        try {
          await navigator.clipboard.writeText(linkTo(button.dataset.labCopy));
          done = true;
        } catch (error) {
          // No clipboard access (an insecure page or a refused permission): the address bar still has the link.
        }
        button.textContent = done ? 'Link copied' : 'Copy the address from the address bar';
        setTimeout(() => {
          button.textContent = words_;
        }, 2500);
      });
    }
  }

  /** The address that reopens one experiment as it stands, without the settings of the others. */
  function linkTo(id) {
    const experiment = EXPERIMENTS.find((each) => each.id === id);
    const query = new URLSearchParams();
    for (const key of [...(experiment.follows ? ['lsurf'] : []), ...experiment.keys]) {
      const value = host.params.get(key);
      if (value !== null) query.set(key, value);
    }
    const text = query.toString().replace(/%2C/g, ',');
    return `${window.location.origin}${window.location.pathname}${text ? `?${text}` : ''}#lab-${id}`;
  }

  function setUpPresets() {
    const holder = byId('lab-interval-presets');
    if (holder.children.length) return;
    const last = data().last_complete_year;
    holder.replaceChildren(...INTERVALS.map(([from, to]) => {
      const button = element('button', { type: 'button', className: 'quiet-button', textContent: `${from}${EN_DASH}${to || last}` });
      button.dataset.from = from;
      if (to) button.dataset.to = to;
      button.addEventListener('click', () => {
        state.from = from;
        state.to = to || last;
        host.params.set('lfrom', state.from, 1998);
        host.params.set('lto', state.to, 2012);
        redraw('interval');
      });
      return button;
    }));
  }

  /** Take the settings held in the address; anything that is not a valid choice is ignored. */
  function readSettings() {
    const get = host.params.get;
    const number = (key) => (/^\d+$/.test(get(key) || '') ? Number(get(key)) : null);
    state.surface = ['combined', 'land', 'ocean'].includes(get('lsurf')) ? get('lsurf') : 'combined';
    const keep = KEEP_STEPS.indexOf(number('keep'));
    state.keep = keep >= 0 ? keep : 3;
    state.omit = new Set((get('omit') || '').split(',').filter((id) => OMIT.some((each) => each.id === id)));
    state.seed = number('seed') || 1;
    state.cover = number('cover');
    state.shares = number('shares');
    state.reference = get('ref') || '1991-2020';
    const methods = get('methods') === null ? DEFAULT_METHODS : get('methods').split(',');
    shown.clear();
    for (const method of METHODS) if (methods.includes(method.id)) shown.add(method.id);
    if (data()) {
      const first = data().first_year;
      const last = data().last_complete_year;
      const from = number('lfrom') ?? 1998;
      const to = number('lto') ?? 2012;
      const valid = from >= first && to <= last && to - from >= 4;
      state.from = valid ? from : 1998;
      state.to = valid ? to : 2012;
    }
    byId('lab-keep').value = state.keep;
    for (const box of byId('lab-omit').querySelectorAll('input')) box.checked = state.omit.has(box.value);
    byId('lab-reference').replaceChildren();
  }

  /* ---------- The list of experiments, and which one is on the bench ---------- */

  const nav = root.querySelector('#lab-nav');
  const pager = byId('lab-pager');
  const navCurrent = element('span', { className: 'chapters-current' });
  const navLinks = new Map();
  const wide = window.matchMedia('(min-width: 70rem)');

  function setUpIndex() {
    const list = element('ol', {}, EXPERIMENTS.map((each, i) => {
      const section = sections[each.id];
      const link = element('a', { href: `#lab-${each.id}` }, [
        element('span', { className: 'index-name' }, [element('span', { className: 'index-number', textContent: String(i + 1) }), section.dataset.nav]),
        element('span', { className: 'index-what', textContent: section.dataset.what }),
        element('span', { className: 'index-uses', textContent: section.dataset.uses }),
      ]);
      navLinks.set(each.id, link);
      return element('li', {}, [link]);
    }));
    const details = element('details', {}, [
      element('summary', {}, [element('span', { className: 'chapters-label', textContent: 'Experiment' }), navCurrent]),
      list,
    ]);
    nav.replaceChildren(details);
    // Beside the experiment the list is always open; in the bar on a narrow screen it opens on request.
    const settle = () => {
      details.open = wide.matches;
    };
    wide.addEventListener('change', settle);
    settle();
    list.addEventListener('click', (event) => {
      if (event.target.closest('a') && !wide.matches) details.open = false;
    });
  }

  /** Put one experiment on the bench: the one the address names, or the one already there. */
  function choose() {
    const named = EXPERIMENTS.find((each) => `#lab-${each.id}` === window.location.hash);
    if (named) current = named.id;
    const index = EXPERIMENTS.findIndex((each) => each.id === current);
    for (const each of EXPERIMENTS) {
      sections[each.id].hidden = each.id !== current;
      if (each.id === current) navLinks.get(each.id).setAttribute('aria-current', 'true');
      else navLinks.get(each.id).removeAttribute('aria-current');
    }
    navCurrent.textContent = `${index + 1} of ${EXPERIMENTS.length}, ${sections[current].dataset.nav}`;

    const step = (to, word) => {
      const other = EXPERIMENTS[to];
      if (!other) return element('span');
      return element('a', { href: `#lab-${other.id}`, className: `pager-${word.toLowerCase()}` }, [
        element('span', { className: 'pager-word', textContent: `${word} experiment` }),
        element('span', { className: 'pager-name', textContent: `${to + 1}. ${sections[other.id].dataset.nav}` }),
      ]);
    };
    pager.replaceChildren(step(index - 1, 'Previous'), step(index + 1, 'Next'));

    // The Surface control is live only for the experiments that use it.
    const follows = EXPERIMENTS[index].follows;
    for (const button of root.querySelectorAll('[data-lab-surface]')) {
      button.disabled = !follows;
      button.setAttribute('aria-pressed', String(follows && button.dataset.labSurface === state.surface));
    }
    byId('lab-surface-control').classList.toggle('is-idle', !follows);
    byId('lab-surface-note').textContent = SURFACE_NOTES[current];
  }

  /* ---------- Drawing ---------- */

  function render() {
    if (root.hidden) return;
    choose();
    if (host.failed()) {
      status.textContent = 'The temperature data didn’t load. Reload the page to try again.';
      return;
    }
    if (!data()) return;
    setUpPresets();
    describeData();
    const needsGrid = current === 'sampling' || current === 'coverage';
    const needsExtra = current === 'weighting' || current === 'baseline';
    if (needsGrid) loadGrid(state.surface);
    if (needsExtra) loadExtra();

    const loaded = needsGrid ? grids[state.surface] : needsExtra ? extra : null;
    status.textContent = loaded === 'failed' ? 'The data for this experiment didn’t load. Reload the page to try again.'
      : loaded === 'loading' ? 'Loading the data for this experiment…' : '';
    redraw(current);
  }

  setUp();
  setUpIndex();
  readSettings();
  choose();
  return { render, readSettings, current: () => current };
}
