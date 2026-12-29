// The Lab: six experiments on the real data. Each changes one analytical
// choice and works the record out again, so the reader can see how much the
// answer depends on it.
//
// The first two redo the last step of the method (the area-weighted average of
// the grid boxes) in the browser, from the same yearly grid files the map
// uses. The others use series the pipeline has already computed, because they
// need the stations themselves, which are too many to send to a browser.

import { createChart, formatNumber, readTheme, svgElement } from './chart.js';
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
  const shown = new Set(['stations', 'hemispheres']);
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
      ...(draws > 1 ? [legendItem(blue, `Nine in ten of ${DRAWS} draws`, { swatch: true })] : []),
    );
    part('caption').textContent = `Unadjusted ${words().name.toLowerCase()}, yearly, in °C from each box’s ${data().station_baseline.join(EN_DASH)} average. `
      + 'A year is left blank when either hemisphere has no kept box with data.';

    const map = parts('lab-map-sampling');
    map('subtitle').textContent = `The ${whole(count)} boxes of ${percent === 100 ? 'the record' : 'this draw'}${left.length ? ', with the left-out regions empty' : ''}.`;
    drawBoxes(map('plot'), { lat: g.lat, lon: g.lon, keep: example.keep, land, label: 'Map of the grid boxes kept.' }, theme);

    // What it did to the answer.
    const span = `${g.years[0]}${EN_DASH}${g.years[g.years.length - 1]}`;
    const full = riseOver(g.years, g.all);
    const sentences = [];
    const rises = series.map((each) => riseOver(g.years, each.values)).filter(Boolean).map((each) => each.rise);
    const complete = series.filter((each) => each.values.filter(isNumber).length >= g.years.length * 0.9);
    if (left.length) {
      const remaining = riseOver(g.years, regionalSeries(g.fields, g.parts, allowed));
      const what = listWithAnd(left.map((each) => each.phrase));
      if (!remaining) {
        sentences.push(`Leaving out ${what} leaves a hemisphere with no data at all, so no global average can be made.`);
      } else {
        const gap = remaining.rise - full.rise;
        sentences.push(`Leaving out ${what}: every remaining box gives ${signed(remaining.rise)} along the ${span} trend, `
          + `${Number(formatNumber(Math.abs(gap), 2)) === 0 ? 'the same as' : `${plain(gap)} ${gap < 0 ? 'less than' : 'more than'}`} the ${signed(full.rise)} from every box.`);
      }
    }
    if (draws > 1 && rises.length >= DRAWS / 2) {
      const [p5, p50, p95] = percentiles(rises, [5, 50, 95]);
      const gaps = series.map((each) => typicalGap(each.values, g.all)).filter(isNumber);
      const [gap] = percentiles(gaps, [50]);
      sentences.push(`With ${whole(count)} boxes chosen at random, the change along the ${span} trend came out between ${signed(p5)} and ${signed(p95)} in nine of every ten draws, with ${signed(p50)} in the middle.`
        + `${left.length ? '' : ` Every box gives ${signed(full.rise)}.`} A single year typically lands ${plain(gap)} from the full record.`);
      if (complete.length < draws) {
        sentences.push(`${draws - complete.length} of the ${draws} draws left a hemisphere with no data in more than a tenth of the years.`);
      }
    } else if (draws > 1) {
      sentences.push(`With only ${whole(count)} boxes, most draws leave a hemisphere empty in the early years, and no trend over ${span} can be fitted.`);
    } else if (!left.length) {
      sentences.push(`Every box: ${signed(full.rise)} along the ${span} trend. Move the slider to keep fewer.`);
    }
    byId('lab-result-sampling').textContent = sentences.join(' ');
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
    const opening = `In ${state.cover}, ${whole(boxCount)} of ${whole(keep.length)} ${words().boxes} had a yearly value, holding ${formatNumber(percent, 0)}% of the ${words().area} area.`;
    byId('lab-result-coverage').textContent = sparse
      ? `${opening} Seen only through those boxes, the change along the ${span} trend is ${signed(sparse.rise)}, against ${signed(full.rise)} with every box, and a single year typically differs by ${plain(typicalGap(thinned, all))}.`
      : `${opening} That leaves a hemisphere with no data, so no global average can be made from it.`;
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

    part('legend').replaceChildren(...METHODS.map((method) => {
      const key = element('span', { className: `legend-key ${method.dash || ''} ${method.thin ? 'thin' : ''}` });
      key.style.setProperty('--key', colorOf(method));
      const button = element('button', { type: 'button', className: 'legend-item' }, [key, method.name]);
      button.dataset.method = method.id;
      button.setAttribute('aria-pressed', String(shown.has(method.id)));
      button.addEventListener('click', () => {
        if (shown.has(method.id)) shown.delete(method.id);
        else shown.add(method.id);
        drawWeighting(readTheme());
        part('legend').querySelector(`[data-method="${method.id}"]`).focus();
      });
      return button;
    }));

    const own = file.weighting.hemispheres;
    const results = Object.fromEntries(METHODS.map((method) => [method.id, riseOver(span, file.weighting[method.id])]));
    const period = `${span[0]}${EN_DASH}${span[span.length - 1]}`;
    part('table').replaceChildren(simpleTable(
      ['Method', `Change along the trend, ${period}`, 'Trend per decade', 'Typical difference from this site’s method in one year'],
      METHODS.map((method) => [
        method.name,
        signed(results[method.id].rise),
        `${formatNumber(results[method.id].fit.perDecade, 3, { sign: true })}${DEGREES}`,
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
    byId('lab-result-weighting').textContent = `In ${state.shares}, ${formatNumber(stations[busiest], 0)}% of the stations were in the band ${file.bands.names[busiest]}, which holds ${formatNumber(file.bands.land_area[busiest], 0)}% of the land. `
      + `Along the ${period} trend, ${METHODS[0].short} gives ${signed(results.stations.rise)}, ${METHODS[1].short} ${signed(results.boxes.rise)}, `
      + `${METHODS[2].short} ${signed(results.area.rise)} and ${METHODS[3].short} ${signed(results.hemispheres.rise)}.`;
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
    byId('lab-baseline-surface').textContent = {
      land: 'Showing the land: the unadjusted station record.',
      ocean: 'Showing the sea surface rebuilt from ICOADS, the one ocean record whose anomalies this site works out itself. Its 2° boxes of ocean play the part of stations.',
      combined: 'Stations and boxes of ocean are recomputed separately, so this shows the land. Choose Ocean above for the sea.',
    }[state.surface];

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
        signed(results[i].rise, 3),
      ]),
    ));

    if (same) {
      byId('lab-result-baseline').textContent = `This is the reference period the site uses: ${whole(home.stations)} ${things} qualify. Choose another to compare.`;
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
    byId('lab-result-baseline').textContent = `Shifting to ${label(chosen)} ${offset > 0 ? 'lowers' : 'raises'} every value by ${plain(offset)} and leaves the change along the trend at ${signed(results[0].rise)}. `
      + `Recomputing from ${label(chosen)} uses ${whole(chosen.stations)} ${things} instead of ${whole(home.stations)} and gives ${signed(results[2].rise)}, `
      + `${Number(formatNumber(Math.abs(moved), 2)) === 0 ? 'the same to two decimals' : `${plain(moved)} ${moved < 0 ? 'less' : 'more'}`}. `
      + `The two lines are furthest apart in ${widestYear}, by ${plain(widest)}.`;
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

    const sentences = [];
    if (fit) {
      const range = isNumber(fit.interval) ? ` ${PLUS_MINUS} ${formatNumber(fit.interval, 2)}` : '';
      sentences.push(`${state.from}${EN_DASH}${state.to}, ${length} years: ${formatNumber(fit.perDecade, 2, { sign: true })}${range}${DEGREES} per decade.`);
      if (isNumber(fit.interval)) {
        sentences.push(fit.interval >= Math.abs(fit.perDecade)
          ? `The ${PLUS_MINUS} is as large as the trend, so this stretch on its own cannot tell a rise from a fall.`
          : `The trend is ${formatNumber(Math.abs(fit.perDecade) / fit.interval, 1)} times its ${PLUS_MINUS}.`);
      }
    }
    if (runs.length >= 3) {
      const all = runs.map((run) => run.perDecade);
      const below = all.filter((value) => value < fit.perDecade).length;
      sentences.push(`The record holds ${runs.length} stretches of ${length} years. Their trends run from ${formatNumber(Math.min(...all), 2, { sign: true })} to ${formatNumber(Math.max(...all), 2, { sign: true })}${DEGREES} per decade, and ${below} of them are lower than this one.`);
    } else {
      sentences.push('This is nearly the whole record, so there are no other stretches of the same length to set it against.');
    }
    byId('lab-result-interval').textContent = sentences.join(' ');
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

    const three = (year) => `${signed(at('land', year))} on land, ${signed(at('ocean', year))} at sea and ${signed(at('combined', year))} for the two together`;
    const ratio = Math.abs(seaEffect[1]) / Math.max(1e-9, Math.abs(seaEffect[0]));
    byId('lab-result-adjustments').textContent = `From ${starts[0]} the adjustments change the trend by ${three(starts[0])}. From ${recent}: ${three(recent)}. `
      + `Swapping the source and processing of the unadjusted sea surface, with no adjustments involved, moves the ${span[0]}${EN_DASH}${last} ocean trend by ${signed(seaEffect[1])}`
      + `${ratio < 0.34 ? ', small beside the adjustments' : ', which is not small beside the adjustments'}. `
      + `In a single year the two unadjusted versions typically differ by ${plain(typicalGap(pairs[1].values, pairs[1].values.map(() => 0)))}.`;
  }

  /* ---------- Controls ---------- */

  const remember = (key, value, fallback) => host.params.set(key, value, fallback);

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
        drawSampling(readTheme());
      });
      return element('label', { className: 'check' }, [box, ` ${each.name}`]);
    }));
    byId('lab-keep').addEventListener('input', (event) => {
      state.keep = Number(event.target.value);
      remember('keep', KEEP_STEPS[state.keep], KEEP_STEPS[3]);
      drawSampling(readTheme());
    });
    byId('lab-redraw').addEventListener('click', () => {
      state.seed += 1;
      remember('seed', state.seed, 1);
      drawSampling(readTheme());
    });
    byId('lab-mask-year').addEventListener('input', (event) => {
      state.cover = Number(event.target.value);
      remember('cover', state.cover, data().first_year);
      drawCoverage(readTheme());
    });
    byId('lab-share-year').addEventListener('input', (event) => {
      state.shares = Number(event.target.value);
      remember('shares', state.shares, data().last_complete_year);
      if (lab()) drawWeighting(readTheme());
    });
    byId('lab-reference').addEventListener('change', (event) => {
      state.reference = event.target.value;
      remember('ref', state.reference, '1991-2020');
      drawBaseline(readTheme());
    });

    const setInterval_ = (from, to) => {
      state.from = from;
      state.to = to;
      remember('lfrom', from, 1998);
      remember('lto', to, 2012);
      drawInterval(readTheme());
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
        drawInterval(readTheme());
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

  /* ---------- Drawing everything ---------- */

  function render() {
    if (root.hidden) return;
    if (host.failed()) {
      status.textContent = 'The temperature data didn’t load. Reload the page to try again.';
      return;
    }
    if (!data()) return;
    const theme = readTheme();
    for (const button of root.querySelectorAll('[data-lab-surface]')) {
      button.setAttribute('aria-pressed', String(button.dataset.labSurface === state.surface));
    }
    setUpPresets();
    loadGrid(state.surface);
    loadExtra();

    const loaded = grids[state.surface];
    const waiting = loaded === 'loading' || extra === 'loading';
    const broken = loaded === 'failed' || extra === 'failed';
    status.textContent = broken ? 'Some of the data for the experiments didn’t load. Reload the page to try again.'
      : waiting ? 'Loading the grid data…' : '';

    if (grid()) {
      drawSampling(theme);
      drawCoverage(theme);
    }
    if (lab()) {
      drawWeighting(theme);
      drawBaseline(theme);
    }
    drawInterval(theme);
    drawAdjustments(theme);
  }

  setUp();
  readSettings();
  return { render, readSettings };
}
