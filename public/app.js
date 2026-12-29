import { LINE_STYLES, chartToPng, createChart, formatNumber, readTheme } from './chart.js';
import { bandName, createHeat } from './heat.js';
import { boxName, createMap } from './map.js';
import { createChapters } from './nav.js';
import { createSheet, nudgeRanges, openExpanded, phone, reveal, setUpFolds, tuckOnScroll } from './ui.js';
import {
  changeAlong, correlation, describe, difference, isNumber, linearTrend, movingAverage, periodMeans, rebaselineMonthly, roundsApart,
  yearToDate,
} from './stats.js';

// The series ids are fixed by the data files and by links people have already
// shared. "raw" is the unadjusted record: what the page calls it changed, the id did not.
const RAW_ID = 'raw';
const ADJUSTED_ID = 'adjusted';
const EN_DASH = '\u2013';
const MINUS = '\u2212';
const PLUS_MINUS = '\u00b1';
const DEGREES = '\u00a0°C';
const SITE = 'simpletemp.alanjones.dev';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

// How the monthly data is reduced to the points on the charts.
const PERIODS = {
  year: { months: ALL_MONTHS, noun: 'year', valuesLabel: 'Yearly values', phrase: 'yearly averages', sub: 'One point per year.' },
  month: { noun: 'month', valuesLabel: 'Monthly values', phrase: 'monthly values', sub: 'One point per month.' },
  djf: { months: [12, 1, 2], previous: [12], noun: 'year', valuesLabel: 'Seasonal values', phrase: `December${EN_DASH}February averages`, sub: 'One point per year, December to February only.' },
  mam: { months: [3, 4, 5], noun: 'year', valuesLabel: 'Seasonal values', phrase: `March${EN_DASH}May averages`, sub: 'One point per year, March to May only.' },
  jja: { months: [6, 7, 8], noun: 'year', valuesLabel: 'Seasonal values', phrase: `June${EN_DASH}August averages`, sub: 'One point per year, June to August only.' },
  son: { months: [9, 10, 11], noun: 'year', valuesLabel: 'Seasonal values', phrase: `September${EN_DASH}November averages`, sub: 'One point per year, September to November only.' },
};

// How a sentence refers to each line, and the few words written at its end on the chart.
const NOUNS = { raw: 'the unadjusted record', adjusted: 'the adjusted record', recon: 'the ICOADS-based record', giss: 'NASA GISTEMP' };
const nounFor = (line) => NOUNS[line.id] || line.name;
const END_LABELS = { raw: 'Unadjusted', adjusted: 'Adjusted', recon: 'ICOADS check', giss: 'NASA' };
const endLabel = (series) => END_LABELS[series.id] || series.name;
const styleOf = (id) => LINE_STYLES[id] || {};

// The page has three surfaces: land and ocean combined, which it opens on, the
// land only and the ocean only. Each has its own regions, lines and map data;
// these are the files and the wording that differ.
const whole = (value) => Math.round(value).toLocaleString('en-US');
const SURFACES = {
  combined: {
    gridFile: 'data/grid-combined.json',
    name: 'Land and ocean',
    area: 'world',
    place: (name) => (name === 'Global' ? 'Global land and ocean' : `${name}, land and ocean`),
    bandCaption: 'The shaded band is the coverage uncertainty of the unadjusted line: how far the average could be off because parts of the world have no observations. It leaves out measurement error.',
    countHeading: null,
    coverageNow: (year, count, percent) => `In ${year}, boxes with data held ${percent}% of the world’s area here.`,
    coverageRule: () => 'The land and ocean views count the stations and the observations at sea.',
    boxes: 'boxes',
    landKey: null,
  },
  land: {
    gridFile: 'data/grid.json',
    name: 'Land',
    area: 'land',
    place: (name) => name,
    bandCaption: 'The shaded band is the coverage uncertainty of the unadjusted line: how far the average could be off because parts of the land have no stations. It leaves out measurement error.',
    countHeading: 'Stations reporting',
    countName: 'Stations',
    countLabel: 'Line chart of the number of stations reporting, by year.',
    coverageNow: (year, count, percent) => `In ${year}, ${whole(count)} stations reported, in boxes holding ${percent}% of the land area here.`,
    coverageRule: (baseline) => `A station is counted only if it has enough values in ${baseline} to be compared with itself.`,
    boxes: 'land boxes',
    landKey: null,
  },
  ocean: {
    gridFile: 'data/grid-ocean.json',
    name: 'Ocean',
    area: 'ocean',
    place: (name) => name,
    bandCaption: 'The shaded band is the coverage uncertainty of the unadjusted line: how far the average could be off because parts of the ocean have no observations. It leaves out measurement error.',
    countHeading: 'Observations per year',
    countName: 'Observations',
    countLabel: 'Line chart of the number of sea surface temperature observations used, by year.',
    coverageNow: (year, count, percent) => `In ${year}, ${whole(count)} observations went into boxes holding ${percent}% of the ocean area here.`,
    coverageRule: () => 'Observations are counted from the Met Office’s HadSST4 files: ship reports for most of the record, joined from the 1980s by buoys, which report far more often.',
    boxes: 'ocean boxes',
    landKey: 'Land',
  },
};

// Thresholds of the map's colour steps: the half-width of the neutral middle
// bin, then the upper edge of the first four steps either side of it.
const MAP_EDGES = {
  anomaly: [0.25, 0.75, 1.5, 2.5, 4],
  anomalyDifference: [0.1, 0.25, 0.5, 1, 2],
  trend: [0.05, 0.15, 0.3, 0.5, 0.8],
  trendDifference: [0.02, 0.05, 0.1, 0.2, 0.4],
};

// The unadjusted and the adjusted line are the comparison the page is about,
// so they start switched on; the others are one click away in the legend.
const DEFAULT_VISIBLE = [RAW_ID, ADJUSTED_ID];
const DEFAULT_REGION = 'combined';

// Settings that belong to the Lab. They live in the same address as the rest,
// so that a link to an experiment reopens it as it was left.
const LAB_KEYS = ['lsurf', 'keep', 'omit', 'seed', 'cover', 'shares', 'ref', 'lfrom', 'lto', 'lstart'];

const state = {
  region: DEFAULT_REGION,
  period: 'year',
  from: null,
  to: null,
  baseline: [1961, 1990],
  smoothing: 0,
  annual: true,
  trend: false,
  band: false,
  visible: new Set(DEFAULT_VISIBLE),
  mapData: 'raw',
  mapShow: 'anomaly',
  mapYear: null,
};
const labParams = new Map();

// The section a link asked for. The page grows as the charts above it are
// drawn, so it is scrolled back into place until the reader moves the page.
let anchor = null;

let data = null;
let dataFailed = false;
let explainer = null; // the walkthrough's examples, once it has been opened
let lab = null;       // the Lab's experiments, once it has been opened
let grid = null;      // the map data of the surface on show, once it has loaded
let land = null;
const grids = {};     // surface -> its map data, or 'loading' or 'failed'
const figures = {};

const byId = (id) => document.getElementById(id);

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function listWithAnd(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function ordinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
}

const signed = (value, decimals = 2) => `${formatNumber(value, decimals, { sign: true })}${DEGREES}`;

/* ---------- Files fetched once and shared ---------- */

const gridFiles = {};
function fetchGrid(which) {
  gridFiles[which] ??= fetch(SURFACES[which].gridFile).then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }).then((loaded) => {
    loaded.parsed = { raw: [], adjusted: [] };
    return loaded;
  });
  return gridFiles[which];
}

let landFile = null;
function fetchLand() {
  landFile ??= fetch('data/land.json').then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  });
  return landFile;
}

let labFile = null;
function fetchLabData() {
  labFile ??= fetch('data/lab.json').then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  });
  return labFile;
}

/* ---------- What the data covers ---------- */

const firstYear = () => data.first_year;
/** Year of the newest month in the file; later than the last complete year for most of the year. */
const newestYear = () => data.first_year + Math.floor((data.months - 1) / 12);
/** Calendar-year averages stop at the last complete year; months and seasons run to the newest month. */
const lastYearFor = (period) => (period === 'year' ? data.last_complete_year : newestYear());
const regionById = (id) => data.regions.find((region) => region.id === id);
const currentRegion = () => regionById(state.region);
/** 'combined', 'land' or 'ocean': which of the three surfaces the chosen region belongs to. */
const surface = () => currentRegion().surface;
const words = () => SURFACES[surface()];
/** The region as a caption names it, which for the combined surface says that it is land and ocean. */
const regionName = () => words().place(currentRegion().name);
const seriesFor = (regionId) => data.series.filter((series) => series.surface === regionById(regionId).surface
  && (!series.regions || series.regions.includes(regionId)));
const seriesHere = () => seriesFor(state.region);
const shownHere = () => seriesHere().filter((series) => state.visible.has(series.id));

/* ---------- Deriving what to draw ---------- */

/** The x positions and names of every point the current period has, over the whole record. */
function allPoints() {
  const first = firstYear();
  const last = lastYearFor(state.period);
  if (state.period === 'month') {
    const count = (last - first + 1) * 12;
    return {
      xs: Array.from({ length: count }, (_, i) => first + Math.floor(i / 12) + ((i % 12) + 0.5) / 12),
      labels: Array.from({ length: count }, (_, i) => `${MONTHS[i % 12]} ${first + Math.floor(i / 12)}`),
      keys: Array.from({ length: count }, (_, i) => `${first + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`),
      perYear: 12,
    };
  }
  const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  return { xs: years, labels: years.map(String), keys: years.map(String), perYear: 1 };
}

/** One series in one region, on the chosen baseline and reduced to the chosen period. */
function periodValues(seriesId, points, regionId = state.region) {
  const monthly = rebaselineMonthly(data.monthly[regionId][seriesId], firstYear(), state.baseline);
  if (state.period === 'month') return points.xs.map((_, i) => (isNumber(monthly[i]) ? monthly[i] : null));
  const period = PERIODS[state.period];
  return periodMeans(monthly, points.xs.length, period.months, period.previous);
}

/** Where the selected years start and stop in a full-length series. */
function selection(points) {
  return [(state.from - firstYear()) * points.perYear, (state.to - firstYear() + 1) * points.perYear];
}

/** The lines each figure is about, as full-length series on the chosen baseline. */
function figureLines(theme, points) {
  const based = {};
  for (const series of seriesHere()) based[series.id] = periodValues(series.id, points);

  const line = (series, more) => ({
    id: series.id,
    name: series.name,
    endLabel: endLabel(series),
    color: theme.series[series.id],
    ...styleOf(series.id),
    ...more,
  });
  const seriesLines = shownHere().map((series) => line(series, { values: based[series.id] }));

  // Every difference is the other record minus the unadjusted one. The adjusted
  // record is always there; the others join it when they are on in the first chart.
  const differenceLines = seriesHere()
    .filter((series) => series.id !== RAW_ID && (series.id === ADJUSTED_ID || state.visible.has(series.id)))
    .map((series) => line(series, {
      name: `${series.name} minus unadjusted`,
      values: difference(based[series.id], based[RAW_ID]),
    }));

  return { based, seriesLines, differenceLines };
}

/** Cut the lines to the selected years and add the overlays that are switched on. */
function buildModel(lines, points, options = {}) {
  let [start, end] = selection(points);
  // The newest year is usually part-finished; don't leave an empty stretch at the end of the axis.
  while (end > start + 2 && !lines.some((line) => isNumber(line.values[end - 1]))) end--;

  const xs = points.xs.slice(start, end);
  const labels = points.labels.slice(start, end);
  const window = state.smoothing * points.perYear;
  const overlayOn = window > 0 || state.trend;
  const layers = [];
  const rows = [];
  const table = [];
  const bands = [];

  for (const line of lines) {
    const values = line.values.slice(start, end);
    const style = { color: line.color, thin: line.thin, dash: line.dash };
    // Smooth over the full record, then cut, so the window can reach outside the selection.
    const smooth = window > 0 ? movingAverage(line.values, window).slice(start, end) : null;
    const fit = linearTrend(xs, values);
    const trend = state.trend && fit
      ? xs.map((x) => (x >= fit.firstYear && x <= fit.lastYear ? fit.at(x) : null))
      : null;

    if (state.annual) layers.push({ id: line.id, ...style, kind: 'annual', values, faded: overlayOn });
    if (smooth) layers.push({ id: line.id, ...style, kind: 'smooth', values: smooth });
    if (trend) layers.push({ id: line.id, color: line.color, kind: 'trend', values: trend });

    // The band goes round the line that carries the story: the smoothed one if there is one.
    const sigma = options.sigma && options.sigma[line.id];
    const centre = smooth || (state.annual ? values : null);
    if (sigma && centre) {
      const spread = (window > 0 ? movingAverage(sigma, window) : sigma).slice(start, end);
      bands.push({
        color: line.color,
        low: centre.map((value, i) => (isNumber(value) && isNumber(spread[i]) ? value - 2 * spread[i] : null)),
        high: centre.map((value, i) => (isNumber(value) && isNumber(spread[i]) ? value + 2 * spread[i] : null)),
      });
    }

    const readout = state.annual ? values : smooth || trend;
    if (readout) rows.push({ id: line.id, name: line.name, color: line.color, dash: line.dash, values: readout });
    table.push({ ...line, values, fit });
  }

  let readoutNote = '';
  if (!state.annual) readoutNote = state.smoothing > 0 ? `${state.smoothing}-year average` : 'trend line';

  // Draw the first line (the unadjusted series) last so it sits on top.
  layers.reverse();
  const halfStep = points.perYear === 12 ? 0.5 / 12 : 0;
  return {
    xs,
    labels,
    keys: points.keys.slice(start, end),
    domain: [xs[0] - halfStep, xs[xs.length - 1] + halfStep],
    layers,
    bands,
    rows,
    table,
    readoutNote,
    endLabels: lines.map((line) => ({ id: line.id, text: line.endLabel })),
    pointNoun: PERIODS[state.period].noun,
    ...options,
  };
}

/* ---------- Figures ---------- */

function setUpFigure(key, { label, fileStem, title }) {
  const root = byId(`figure-${key}`);
  const part = (role) => root.querySelector(`[data-role="${role}"]`);
  const mount = element('div');
  const message = element('p', { className: 'plot-message', hidden: true });
  part('plot').replaceChildren(mount, message);

  const figure = {
    root,
    title,
    subtitle: part('subtitle'),
    legend: part('legend'),
    caption: part('caption'),
    table: part('table'),
    mount,
    message,
    chart: createChart(mount, { label, shape: { ratio: 0.46, least: 250, most: 430 } }),
    model: null,
    showTable: false,
    fileStem,
  };

  const toggle = part('table-toggle');
  toggle.addEventListener('click', () => {
    figure.showTable = !figure.showTable;
    toggle.setAttribute('aria-pressed', String(figure.showTable));
    toggle.textContent = figure.showTable ? 'Show chart' : 'Show table';
    render();
  });
  part('download-csv').addEventListener('click', () => downloadCsv(figure));
  part('download-png').addEventListener('click', () => downloadPng(figure));
  part('expand').addEventListener('click', () => {
    const model = figure.model;
    if (!model || !model.layers.length) return;
    openExpanded({
      title,
      subtitle: `${figure.subtitle.textContent}${model.readoutNote ? ` Showing the ${model.readoutNote}.` : ''}`,
      legend: model.table.map((line) => element('span', { className: 'legend-item' }, [legendKey(line.color, line), line.name])),
      draw(mount) {
        createChart(mount, { label, shape: { fill: true } }).update(model, readTheme());
      },
    });
  });

  figures[key] = figure;
}

function renderFigure(figure, model, theme, emptyMessage) {
  figure.model = model;
  const nothingToDraw = model.layers.length === 0;
  const problem = emptyMessage
    || (nothingToDraw ? `${phone.matches ? 'Tap Change, then More options, and' : 'Under More options,'} turn on the values, a smoothing window or the trend to draw the lines.` : '');

  figure.message.textContent = problem;
  figure.message.hidden = !problem;
  figure.mount.hidden = Boolean(problem) || figure.showTable;
  figure.table.hidden = Boolean(problem) || !figure.showTable;
  for (const button of figure.root.querySelectorAll('.figure-actions button')) button.disabled = Boolean(problem);

  if (problem) return;
  if (figure.showTable) figure.table.replaceChildren(dataTable(model));
  else figure.chart.update(model, theme);
}

function legendKey(color, style = {}) {
  const key = element('span', { className: `legend-key ${style.dash || ''} ${style.thin && !style.dash ? 'thin' : ''}` });
  key.style.setProperty('--key', color);
  return key;
}

// Whether the reader has opened or shut the list of records to compare with; null until they do.
let compareOpen = null;

/** The first chart's legend is also its switches: this site's two records, then the ones to compare them with. */
function renderSeriesLegend(figure, theme) {
  const button = (series) => {
    const shown = state.visible.has(series.id);
    const node = element('button', { type: 'button', className: 'legend-item' }, [
      legendKey(theme.series[series.id], styleOf(series.id)),
      series.name,
    ]);
    node.dataset.series = series.id;
    node.setAttribute('aria-pressed', String(shown));
    node.title = shown ? `Hide ${series.name}` : `Show ${series.name}`;
    node.addEventListener('click', () => {
      if (shown) state.visible.delete(series.id);
      else state.visible.add(series.id);
      render();
      figure.legend.querySelector(`[data-series="${series.id}"]`).focus();
    });
    return node;
  };
  const available = seriesHere();
  const own = available.filter((series) => series.id === RAW_ID || series.id === ADJUSTED_ID);
  const others = available.filter((series) => !own.includes(series));
  const groups = [element('span', { className: 'legend-group' }, own.map(button))];
  if (others.length) {
    // On a phone the records to compare with wait behind one word, unless one of them is on the chart.
    const open = compareOpen ?? others.some((series) => state.visible.has(series.id));
    const more = element('button', { type: 'button', className: 'legend-more', textContent: open ? 'Fewer' : 'Compare with…' });
    more.setAttribute('aria-expanded', String(open));
    more.addEventListener('click', () => {
      compareOpen = !open;
      renderSeriesLegend(figure, theme);
      figure.legend.querySelector('.legend-more').focus();
    });
    groups.push(element('span', { className: `legend-group${open ? '' : ' is-folded'}` }, [
      element('span', { className: 'legend-label', textContent: 'Compare with' }),
      ...others.map(button),
    ]), more);
  }
  figure.legend.replaceChildren(...groups);
}

function renderPlainLegend(figure, lines) {
  figure.legend.replaceChildren(
    ...lines.map((line) => element('span', { className: 'legend-item' }, [legendKey(line.color, line), line.name])),
  );
}

function pointHeading() {
  return state.period === 'month' ? 'Month' : 'Year';
}

function dataTable(model) {
  const head = element('tr', {}, [
    element('th', { scope: 'col', textContent: pointHeading() }),
    ...model.table.map((line) => element('th', { scope: 'col', textContent: `${line.name}, °C` })),
  ]);
  const body = model.labels.map((label, i) => element('tr', {}, [
    element('th', { scope: 'row', textContent: label }),
    ...model.table.map((line) => element('td', { textContent: formatNumber(line.values[i], 3, { sign: true }) || 'no data' })),
  ]));
  return element('table', {}, [element('thead', {}, [head]), element('tbody', {}, body)]);
}

/* ---------- Words and numbers around the figures ---------- */

function rangeLabel() {
  return `${state.from}${EN_DASH}${state.to}`;
}

function baselineLabel() {
  return `${state.baseline[0]}${EN_DASH}${state.baseline[1]}`;
}

function trendText(fit, decimals = 2) {
  const slope = formatNumber(fit.perDecade, decimals, { sign: true });
  return isNumber(fit.interval) ? `${slope} ${PLUS_MINUS} ${formatNumber(fit.interval, decimals)}` : slope;
}

/** The change along the fitted trend for the unadjusted and adjusted records of one region, over the selected years. */
function trendChanges(regionId, points) {
  const [start, end] = selection(points);
  const xs = points.xs.slice(start, end);
  const fits = [RAW_ID, ADJUSTED_ID].map((id) => linearTrend(xs, periodValues(id, points, regionId).slice(start, end)));
  if (!fits[0] || !fits[1]) return null;
  const raw = changeAlong(fits[0]);
  const adjusted = changeAlong(fits[1]);
  // The difference is taken before anything is rounded, so the three numbers can disagree in the last digit.
  return { raw, adjusted, gap: adjusted - raw };
}

/** The short answer beside the first chart: the change each record shows, and the difference. */
function renderHeadline(points, theme) {
  const holder = byId('headline');
  const changes = trendChanges(state.region, points);
  holder.hidden = !changes;
  if (!changes) return;
  const { raw, adjusted, gap } = changes;

  // Each change is also a bar from zero, all three on one scale, so the eye can
  // weigh the difference against the whole before reading a digit.
  const low = Math.min(0, raw, adjusted);
  const reach = Math.max(0, raw, adjusted) - low || 1;
  const percent = (value) => `${(((value - low) / reach) * 100).toFixed(2)}%`;
  const width = (value) => `${((Math.abs(value) / reach) * 100).toFixed(2)}%`;
  const result = (label, color, value, from, isGap = false) => {
    const fill = element('span');
    fill.style.setProperty('--from', percent(from));
    fill.style.setProperty('--size', width(value));
    if (color) fill.style.setProperty('--key', color);
    const bar = element('span', { className: 'result-bar' }, [fill]);
    bar.setAttribute('aria-hidden', 'true');
    return element('div', { className: `result-row${isGap ? ' is-gap' : ''}` }, [
      element('dt', {}, [...(color ? [legendKey(color)] : []), label]),
      element('dd', {}, [element('span', { className: 'result-value', textContent: signed(value) }), bar]),
    ]);
  };
  byId('headline-span').textContent = `${regionName()}, ${rangeLabel()}, ${PERIODS[state.period].phrase}`;
  byId('headline-results').replaceChildren(
    result('Unadjusted', theme.series[RAW_ID], raw, Math.min(0, raw)),
    result('Adjusted', theme.series[ADJUSTED_ID], adjusted, Math.min(0, adjusted)),
    result('Adjusted minus unadjusted', null, gap, Math.min(raw, adjusted), true),
  );
  // Three numbers, each rounded on its own, can disagree in the last digit; say why when they do.
  byId('headline-rounding').hidden = !roundsApart(raw, adjusted);

  const size = `${formatNumber(Math.abs(gap), 2)}${DEGREES}`;
  let sentence;
  if (Number(formatNumber(Math.abs(gap), 2)) === 0) {
    sentence = 'Over these years the adjustments make no difference to the trend.';
  } else if (raw > 0 && adjusted > 0 && gap > 0) {
    sentence = `Over these years the adjustments add ${size} to the trend. About ${Math.round((raw / adjusted) * 100)}% of the adjusted change is in the unadjusted record already.`;
  } else if (raw > 0 && adjusted > 0) {
    sentence = `Over these years the adjusted record warms ${size} less than the unadjusted one.`;
  } else {
    sentence = `Over these years the adjustments change the trend by ${signed(gap)}.`;
  }
  byId('headline-sentence').textContent = sentence;
}

function seriesCaption(model) {
  const sentences = [];
  const trends = model.table.filter((line) => line.fit);
  if (trends.length) {
    const each = trends.map((line) => `${line.name} ${trendText(line.fit)}${DEGREES}`);
    sentences.push(`Trend per decade over ${rangeLabel()}: ${listWithAnd(each)}. The ${PLUS_MINUS} covers how well a straight line fits, not errors in the data.`);
  }
  if (model.bands.length) sentences.push(words().bandCaption);
  if (model.table.some((line) => line.id === 'recon')) {
    sentences.push('The dashed blue line is a check: the unadjusted record rebuilt with the sea surface taken from a separate archive, ICOADS, and processed by this site.');
  }
  const missing = data.series.filter((series) => series.surface === surface() && state.visible.has(series.id)
    && series.regions && !series.regions.includes(state.region));
  if (missing.length) {
    sentences.push(`${listWithAnd(missing.map((series) => series.name))} ${missing.length > 1 ? 'are' : 'is'} not published for this region.`);
  }
  return sentences.join(' ');
}

/** Mean of the first and of the last third of a series, to say which way it drifts. */
function drift(values) {
  const present = values.filter(isNumber);
  if (present.length < 9) return null;
  const third = Math.floor(present.length / 3);
  const average = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
  return average(present.slice(-third)) - average(present.slice(0, third));
}

function differenceCaption(model) {
  const sentences = [];
  const adjusted = model.table.find((line) => line.id === ADJUSTED_ID);
  const change = adjusted ? drift(adjusted.values) : null;
  if (change !== null) {
    if (change > 0.03) sentences.push('The adjusted-minus-unadjusted line rises: the adjustments cool the early years relative to recent ones, which increases the warming over these years.');
    else if (change < -0.03) sentences.push('The adjusted-minus-unadjusted line falls: the adjustments warm the early years relative to recent ones, which reduces the warming over these years.');
    else sentences.push('The adjusted-minus-unadjusted line stays close to flat: the adjustments barely change the warming over these years.');
  }
  for (const line of model.table.filter((each) => each.id !== ADJUSTED_ID)) {
    const summary = describe(model.labels, line.values);
    if (!summary) continue;
    const size = formatNumber(Math.abs(summary.mean), 2);
    sentences.push(Number(size) === 0
      ? `${line.endLabel} averages the same as the unadjusted record over ${rangeLabel()}.`
      : `${line.endLabel} averages ${size}${DEGREES} ${summary.mean < 0 ? 'cooler' : 'warmer'} than the unadjusted record over ${rangeLabel()}.`);
  }
  if (state.region === 'conus') {
    sentences.push('The gap is larger here than in any other region on this site. Much of it corrects one documented change: over the twentieth century many volunteer observers in the United States moved their daily reading from the late afternoon to the morning, which makes the later readings run cooler (Vose and co-authors 2003, under further reading).');
  }
  if (model.table.some((line) => line.id === 'giss' || line.id === 'crutem')) {
    sentences.push('A published record differs from the unadjusted one by more than its adjustments: it also fills or weights unobserved regions in its own way.');
  }
  return sentences.join(' ');
}

function simpleTable(columns, rows) {
  return element('table', {}, [
    element('thead', {}, [element('tr', {}, columns.map((textContent) => element('th', { scope: 'col', textContent })))]),
    element('tbody', {}, rows.map(([name, ...cells]) => element('tr', {}, [
      element('th', { scope: 'row' }, [name]),
      ...cells.map((textContent) => element('td', { textContent })),
    ]))),
  ]);
}

function seriesName(line) {
  return element('span', { className: 'series-name' }, [legendKey(line.color, line), line.name]);
}

function renderNumbers(model) {
  byId('numbers-title').textContent = `Numbers for ${rangeLabel()}`;
  const holder = byId('numbers-table');
  const note = byId('numbers-note');
  if (model.table.length === 0) {
    holder.replaceChildren(element('p', { className: 'cell-note', textContent: 'Turn on a line in the first chart’s legend to see its numbers.' }));
    note.textContent = '';
    return;
  }

  const noun = PERIODS[state.period].noun;
  const columns = ['Line', 'Trend per decade, °C', 'Change along the trend, °C', 'Average, °C', 'Standard deviation, °C', `Coolest ${noun}`, `Warmest ${noun}`, 'Correlation with unadjusted'];
  const raw = model.table.find((line) => line.id === RAW_ID);
  const extreme = (point) => `${formatNumber(point.value, 2, { sign: true })} (${point.year})`;

  const rows = model.table.map((line) => {
    const summary = describe(model.labels, line.values);
    const r = raw && line.id !== RAW_ID ? correlation(raw.values, line.values) : null;
    const cells = summary
      ? [
        line.fit ? trendText(line.fit, 3) : EN_DASH,
        line.fit ? formatNumber(changeAlong(line.fit), 2, { sign: true }) : EN_DASH,
        formatNumber(summary.mean, 3, { sign: true }),
        formatNumber(summary.stdDev, 3),
        extreme(summary.min),
        extreme(summary.max),
        isNumber(r) ? formatNumber(r, 3) : EN_DASH,
      ]
      : Array(columns.length - 1).fill(EN_DASH);
    return [seriesName(line), ...cells];
  });

  holder.replaceChildren(simpleTable(columns, rows));
  note.textContent = `${regionName()}, ${PERIODS[state.period].phrase}, measured from the ${baselineLabel()} average. The ${PLUS_MINUS} is two standard errors of the fitted trend, widened because one ${noun} resembles the next. It does not include coverage, measurement or method uncertainty.`;
}

/** The part-finished year, against the same months of every earlier year. */
function renderSoFar(theme) {
  const section = byId('so-far');
  const year = data.last_complete_year + 1;
  const rows = [];
  for (const series of shownHere()) {
    const monthly = rebaselineMonthly(data.monthly[state.region][series.id], firstYear(), state.baseline);
    const soFar = yearToDate(monthly, firstYear(), year);
    if (!soFar) continue;
    const months = soFar.months === 1 ? 'Jan' : `Jan${EN_DASH}${MONTHS[soFar.months - 1]}`;
    rows.push([
      seriesName({ color: theme.series[series.id], name: series.name, ...styleOf(series.id) }),
      months,
      formatNumber(soFar.mean, 2, { sign: true }),
      formatNumber(soFar.previous, 2, { sign: true }) || EN_DASH,
      `${ordinal(soFar.rank)} warmest of ${soFar.of}`,
      soFar.record ? `${formatNumber(soFar.record.value, 2, { sign: true })} (${soFar.record.year})` : EN_DASH,
    ]);
  }
  section.hidden = rows.length === 0;
  if (rows.length === 0) return;
  byId('so-far-title').textContent = `${year} so far`;
  byId('so-far-table').replaceChildren(simpleTable(
    ['Line', 'Months so far', `${year}, °C`, `Same months of ${year - 1}, °C`, `Rank since ${firstYear()}`, 'Warmest before this year'],
    rows,
  ));
  byId('so-far-note').textContent = `${regionName()}, measured from the ${baselineLabel()} average. Each line is compared over the months it has for ${year}, so the rows can cover different months.`;
}

/* ---------- Land, ocean and both, side by side ---------- */

function setUpSurfaces() {
  const root = byId('figure-surfaces');
  const part = (role) => root.querySelector(`[data-role="${role}"]`);
  const panels = ['land', 'ocean', 'combined'].map((which) => {
    const heading = element('h4');
    const number = element('p', { className: 'panel-number' });
    const mount = element('div', { className: 'plot' });
    const open = element('button', { type: 'button', className: 'text-button panel-link' });
    const panel = element('div', { className: 'panel' }, [heading, number, mount, open]);
    const entry = {
      which, panel, heading, number, open, region: null,
      chart: createChart(mount, { label: '', shape: { ratio: 0.6, least: 150, most: 200 } }),
    };
    open.addEventListener('click', () => {
      if (!entry.region) return;
      state.region = entry.region.id;
      render();
      byId('q-observations').scrollIntoView();
    });
    return entry;
  });
  part('panels').replaceChildren(...panels.map(({ panel }) => panel));

  // Three charts side by side do not fit a phone, and three in a stack cannot
  // be compared by eye. There the three lines share one chart instead.
  const together = part('together');
  figures.surfaces = {
    root, subtitle: part('subtitle'), caption: part('caption'), table: part('table'), panels,
    row: part('panels'),
    together,
    legend: together.querySelector('[data-role="legend"]'),
    links: together.querySelector('[data-role="links"]'),
    chart: createChart(together.querySelector('[data-role="plot"]'), { label: '', shape: { ratio: 0.62, least: 220, most: 300 } }),
  };
  phone.addEventListener('change', render);
}

// How the three surfaces are told apart where they share a chart: by dash, as
// everywhere on this site that lines of one kind sit together.
const SURFACE_LINES = {
  combined: { name: 'Land and ocean', short: 'Both' },
  land: { name: 'Land', short: 'Land', dash: 'long', thin: true },
  ocean: { name: 'Ocean', short: 'Ocean', dash: 'short', thin: true },
};

function renderSurfaces(points, theme) {
  const figure = figures.surfaces;
  const [start, end] = selection(points);
  const xs = points.xs.slice(start, end);
  const labels = points.labels.slice(start, end);
  const band = currentRegion().band;

  // The same stretch of latitude on each surface, where there is one.
  const shown = [];
  for (const entry of figure.panels) {
    entry.region = data.regions.find((region) => region.surface === entry.which && region.band === band
      && (region.id === state.region || !/conus/.test(state.region))) || null;
    if (entry.which === surface()) entry.region = currentRegion();
    entry.panel.hidden = !entry.region;
    if (!entry.region) continue;
    const values = difference(
      periodValues(ADJUSTED_ID, points, entry.region.id).slice(start, end),
      periodValues(RAW_ID, points, entry.region.id).slice(start, end),
    );
    shown.push({ entry, values, changes: trendChanges(entry.region.id, points) });
  }

  // One value axis for every panel, so the sizes can be compared by eye.
  const everything = shown.flatMap(({ values }) => values.filter(isNumber));
  const reach = Math.max(0.2, ...everything.map(Math.abs)) * 1.08;
  const rows = [];
  const compact = phone.matches;
  figure.row.hidden = compact;
  figure.together.hidden = !compact;
  for (const { entry, values, changes } of shown) {
    const name = SURFACES[entry.which].name;
    if (changes) rows.push([name, signed(changes.raw), signed(changes.adjusted), signed(changes.gap)]);
    if (compact) continue;
    const fit = linearTrend(xs, values);
    const line = fit ? xs.map((x) => (x >= fit.firstYear && x <= fit.lastYear ? fit.at(x) : null)) : null;
    entry.heading.textContent = name;
    entry.number.replaceChildren(
      'Effect on the change along the trend: ',
      element('strong', { textContent: changes ? signed(changes.gap) : EN_DASH }),
    );
    entry.open.hidden = entry.which === surface();
    entry.open.textContent = `Show ${name.toLowerCase()} in every chart`;
    entry.chart.update({
      label: `Line chart of the adjusted record minus the unadjusted record for ${SURFACES[entry.which].place(entry.region.name)}.`,
      xs,
      labels,
      domain: [xs[0], xs[xs.length - 1]],
      range: [-reach, reach],
      layers: [
        ...(line ? [{ id: 'fit', color: theme.secondary, kind: 'trend', values: line }] : []),
        { id: 'difference', color: theme.ink, kind: 'annual', values },
      ],
      rows: [{ name: 'Adjusted minus unadjusted', color: theme.ink, values }],
      pointNoun: PERIODS[state.period].noun,
    }, theme);
  }

  if (compact) {
    // The combined line goes last so that it is drawn on top.
    const lines = [...shown].sort((a, b) => (a.entry.which === 'combined') - (b.entry.which === 'combined'))
      .map(({ entry, values }) => ({ id: entry.which, color: theme.ink, values, ...SURFACE_LINES[entry.which] }));
    figure.legend.replaceChildren(
      ...lines.map((line) => element('span', { className: 'legend-item' }, [legendKey(line.color, line), line.name])),
    );
    figure.chart.update({
      label: 'Line chart of the adjusted record minus the unadjusted record on each surface.',
      xs,
      labels,
      domain: [xs[0], xs[xs.length - 1]],
      range: [-reach, reach],
      layers: lines.map((line) => ({ id: line.id, color: line.color, kind: 'annual', dash: line.dash, thin: line.thin, values: line.values })),
      rows: [...lines].reverse().map((line) => ({ name: line.name, color: line.color, dash: line.dash, values: line.values })),
      endLabels: lines.map((line) => ({ id: line.id, text: line.short })),
      pointNoun: PERIODS[state.period].noun,
    }, theme);
    figure.links.replaceChildren(...shown.filter(({ entry }) => entry.which !== surface()).map(({ entry }) => {
      const open = element('button', {
        type: 'button', className: 'text-button', textContent: `Show ${SURFACES[entry.which].name.toLowerCase()} in every chart`,
      });
      open.addEventListener('click', () => {
        state.region = entry.region.id;
        render();
        byId('q-observations').scrollIntoView();
      });
      return open;
    }));
  }

  figure.subtitle.textContent = compact
    ? `Adjusted minus unadjusted for the same latitudes on each surface, ${rangeLabel()}, in °C.`
    : `Adjusted minus unadjusted for the same latitudes on each surface, ${rangeLabel()}, in °C. All panels share one scale; the dashed line is the fitted trend of the difference.`;
  figure.table.replaceChildren(simpleTable(
    ['Change along the trend', 'Unadjusted', 'Adjusted', 'Adjusted minus unadjusted'], rows,
  ));
  byId('figure-surfaces').querySelector('[data-role="rounding"]').hidden = !shown.some(({ changes }) => changes && roundsApart(changes.raw, changes.adjusted));
  figure.caption.textContent = shown.length > 1
    ? 'A difference that rises over time means the adjustments increase the warming; one that falls means they reduce it. On land the corrections are mostly for station moves and changes of instrument and observing time. At sea they are for changes in how ships and buoys measure, and early readings from buckets, which ran cold, are corrected upwards. The two do not have to agree in direction, and over long periods they often do not.'
    : 'This region exists on one surface only, so there is nothing to set beside it.';
}

/* ---------- Coverage ---------- */

function setUpCoverage() {
  const root = byId('figure-coverage');
  const part = (role) => root.querySelector(`[data-role="${role}"]`);
  const shape = { ratio: 0.5, least: 200, most: 300 };
  const figure = {
    root,
    subtitle: part('subtitle'),
    caption: part('caption'),
    panels: part('panels'),
    countPanel: part('count-panel'),
    percentTitle: part('percent-title'),
    countTitle: part('count-title'),
    table: part('table'),
    percent: createChart(part('plot-percent'), { label: '', shape }),
    stations: createChart(part('plot-stations'), { label: '', shape }),
    showTable: false,
    years: [],
    values: null,
  };
  const toggle = part('table-toggle');
  toggle.addEventListener('click', () => {
    figure.showTable = !figure.showTable;
    toggle.setAttribute('aria-pressed', String(figure.showTable));
    toggle.textContent = figure.showTable ? 'Show charts' : 'Show table';
    render();
  });
  part('download-csv').addEventListener('click', () => {
    const { percent, count } = figure.values;
    const lines = [`Year,Share of the ${words().area} area in boxes with data (%)${count ? `,${words().countHeading}` : ''}`];
    figure.years.forEach((year, i) => lines.push(`${year},${percent[i]}${count ? `,${count[i]}` : ''}`));
    saveFile(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }), `simpletemp_coverage_${state.region}_${figure.years[0]}-${figure.years[figure.years.length - 1]}.csv`);
  });
  figures.coverage = figure;
}

function renderCoverage(theme) {
  const figure = figures.coverage;
  const coverage = data.coverage[state.region];
  const start = state.from - firstYear();
  const end = Math.min(state.to, data.last_complete_year) - firstYear() + 1;
  const years = Array.from({ length: end - start }, (_, i) => state.from + i);
  const percent = coverage.percent.slice(start, end);
  // The combined surface has no single count: stations on land, observations at sea.
  const count = coverage.count && coverage.count.slice(start, end);
  figure.years = years;
  figure.values = { percent, count };

  const { area, countHeading, countName, countLabel } = words();
  figure.countPanel.hidden = !count;
  figure.subtitle.textContent = `${regionName()}, ${years[0]}${EN_DASH}${years[years.length - 1]}. A 5° box counts as covered in a month when it has at least one value; a year is the average of its months.`;
  figure.percentTitle.textContent = `Share of the ${area} area in boxes with data`;
  figure.countTitle.textContent = countHeading || '';
  figure.panels.hidden = figure.showTable;
  figure.table.hidden = !figure.showTable;

  const model = (name, label, values, format, tickFormat, range) => ({
    label,
    xs: years,
    labels: years.map(String),
    domain: [years[0], years[years.length - 1]],
    layers: [{ id: 'coverage', color: theme.ink, kind: 'annual', values }],
    rows: [{ name, color: theme.ink, values }],
    zeroBased: true,
    range,
    format,
    tickFormat,
  });
  const percentHeading = `Area covered, %`;
  if (figure.showTable) {
    figure.table.replaceChildren(simpleTable(
      ['Year', percentHeading, ...(count ? [countHeading] : [])],
      years.map((year, i) => [String(year), formatNumber(percent[i], 1), ...(count ? [whole(count[i])] : [])]),
    ));
  } else {
    figure.percent.update(model(
      'Area covered', `Line chart of the share of the ${area} area in grid boxes with data, by year.`,
      percent, (value) => `${formatNumber(value, 1)}%`, (tick) => `${tick}%`, [0, 100],
    ), theme);
    const compact = (value) => (value >= 1e6 ? `${formatNumber(value / 1e6, value >= 1e7 ? 0 : 1)}M` : value >= 1e4 ? `${Math.round(value / 1e3)}k` : whole(value));
    if (count) figure.stations.update(model(countName, countLabel, count, whole, compact), theme);
  }

  const last = years.length - 1;
  const peak = describe(years, percent).max;
  figure.caption.textContent = `${words().coverageNow(years[last], count && count[last], formatNumber(percent[last], 0))} `
    + `The most was ${formatNumber(peak.value, 0)}%, in ${peak.year}. ${words().coverageRule(data.station_baseline.join(EN_DASH))} `
    + 'Both records use the same boxes, so this is the coverage of each.';
}

/* ---------- Coverage by latitude ---------- */

function setUpLatitude() {
  const root = byId('figure-latitude');
  const part = (role) => root.querySelector(`[data-role="${role}"]`);
  const figure = {
    root, title: part('title'), subtitle: part('subtitle'), legend: part('legend'), caption: part('caption'), plot: part('plot'),
    heat: null, file: null, failed: false, shown: null,
  };
  part('download-csv').addEventListener('click', () => {
    if (!figure.shown) return;
    const { years, bands, values } = figure.shown;
    const lines = [`Year,${bands.map((band) => `"${bandName(band)}"`).join(',')}`];
    years.forEach((year, i) => lines.push(`${year},${values[i].map((value) => (value === null ? '' : value)).join(',')}`));
    saveFile(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }), `simpletemp_coverage-by-latitude_${surface()}_${years[0]}-${years[years.length - 1]}.csv`);
  });
  figures.latitude = figure;

  const load = () => {
    fetchLabData().then((file) => {
      figure.file = file;
      const mount = element('div');
      figure.plot.replaceChildren(mount);
      figure.heat = createHeat(mount);
      part('download-csv').disabled = false;
    }).catch((error) => {
      console.error(error);
      figure.failed = true;
    }).finally(render);
  };
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        load();
      }
    }, { rootMargin: '800px' });
    observer.observe(root);
  } else {
    load();
  }
}

function renderLatitude(theme) {
  const figure = figures.latitude;
  const { area } = words();
  figure.title.textContent = `Share of the ${area} area with data, by latitude and year`;
  if (!figure.heat) {
    figure.plot.querySelector('.plot-message').textContent = figure.failed
      ? 'The coverage data didn’t load. Reload the page to try again.' : 'Loading the coverage data…';
    return;
  }
  const all = figure.file.coverage_by_latitude[surface()];
  const start = state.from - figure.file.first_year;
  const end = Math.min(state.to, data.last_complete_year) - figure.file.first_year + 1;
  const years = Array.from({ length: end - start }, (_, i) => state.from + i);
  const values = all.slice(start, end);
  const bands = Array.from({ length: values[0].length }, (_, i) => ({ south: -90 + i * 5, north: -85 + i * 5 }));
  figure.shown = { years, bands, values };

  figure.subtitle.textContent = `${SURFACES[surface()].name}, every 5° band of latitude, ${years[0]}${EN_DASH}${years[years.length - 1]}. This is the whole globe whichever region is chosen above.`;
  const swatch = (color, label, extra = '') => {
    const mark = element('span', { className: `scale-swatch ${extra}` });
    if (color) mark.style.setProperty('--swatch', color);
    return element('span', { className: 'scale-key' }, [mark, label]);
  };
  figure.legend.replaceChildren(element('div', { className: 'scale-keys' }, [
    swatch(theme.page, 'No data'),
    ...theme.sequence.map((color, i) => swatch(color, `${i === 0 ? 'up to 20' : `${i * 20}${EN_DASH}${(i + 1) * 20}`}%`)),
    // A band that holds none of this surface, such as land at the latitude of the Southern Ocean.
    ...(values.some((year) => year.includes(null)) ? [swatch(null, `No ${area} at this latitude`, 'is-missing')] : []),
  ]));
  figure.heat.update({
    years,
    bands,
    values,
    label: `Chart of the share of the ${area} area with data in each 5 degree band of latitude, by year.`,
    describe(year, band) {
      const value = values[year][band];
      return {
        title: `${bandName(bands[band])}, ${years[year]}`,
        lines: [value === null ? `No ${area} at this latitude` : `${formatNumber(value, 0)}% of the ${area} area has data`],
      };
    },
  }, theme);
  figure.caption.textContent = surface() === 'ocean'
    ? 'The gaps are not spread evenly. The southern ocean and the polar seas were barely sampled before the middle of the twentieth century, and both world wars leave a visible dent. Gaps like these matter more than their area suggests when the missing region behaves differently from the rest.'
    : 'The gaps are not spread evenly. The far north and the far south fill in late, and the tropics and the southern mid-latitudes are thin in the early decades. Gaps like these matter more than their area suggests when the missing region behaves differently from the rest.';
}

/* ---------- Map ---------- */

/** One year of one data set as numbers in °C, parsed on first use. */
function gridYear(dataset, yearIndex) {
  const cache = grid.parsed[dataset];
  if (!cache[yearIndex]) {
    cache[yearIndex] = grid[dataset][yearIndex].split(',').map((field) => (field === '' ? null : Number(field) / 100));
  }
  return cache[yearIndex];
}

function mapYears() {
  const from = Math.max(state.from, grid.first_year);
  const to = Math.min(state.to, grid.first_year + grid.years - 1);
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}

/** Per-box value for the current map settings. */
function mapValues() {
  const boxCount = grid.lat.length;
  const pick = (yearIndex) => {
    if (state.mapData !== 'difference') return gridYear(state.mapData, yearIndex);
    return difference(gridYear('adjusted', yearIndex), gridYear('raw', yearIndex));
  };
  if (state.mapShow === 'anomaly') return pick(state.mapYear - grid.first_year);

  // A box needs data in two thirds of the years, and at least ten, to get a trend.
  const years = mapYears();
  const needed = Math.max(10, Math.ceil(years.length * 2 / 3));
  const byYear = years.map((year) => pick(year - grid.first_year));
  return Array.from({ length: boxCount }, (_, box) => {
    const values = byYear.map((row) => row[box]);
    if (values.filter(isNumber).length < needed) return null;
    const fit = linearTrend(years, values);
    return fit ? fit.perDecade : null;
  });
}

function scaleLegend(edges, theme, unit, ends, missing) {
  const steps = [
    ...theme.map.cool.map((color, i) => ({ color, edge: -edges[i] })).reverse(),
    { color: theme.map.middle, edge: edges[0] },
    ...theme.map.warm.map((color, i) => ({ color, edge: edges[i + 1] })),
  ];
  const scale = element('div', { className: 'scale' }, steps.map((step, i) => {
    const swatch = element('div', { className: 'scale-swatch' });
    swatch.style.setProperty('--swatch', step.color);
    const isLast = i === steps.length - 1;
    const edge = element('span', { className: 'scale-edge', textContent: isLast ? '' : formatNumber(step.edge, 2, { sign: true }).replace(/\.?0+$/, '') });
    return element('div', { className: 'scale-step' }, [swatch, edge]);
  }));
  const key = (label, color, extra = '') => {
    const swatch = element('span', { className: `scale-swatch ${extra}` });
    if (color) swatch.style.setProperty('--swatch', color);
    return element('span', { className: 'scale-key' }, [swatch, label]);
  };
  const keys = [
    key(`Within ${PLUS_MINUS}${formatNumber(edges[0], 2).replace(/0+$/, '')} of zero`, theme.map.middle),
    key(missing, null, 'is-missing'),
  ];
  if (words().landKey) keys.push(key(words().landKey, theme.map.land));
  const top = element('div', { className: 'scale-end' }, [
    element('span', { textContent: ends[0] }),
    element('span', { textContent: unit }),
    element('span', { textContent: ends[1] }),
  ]);
  return [element('div', {}, [top, scale]), element('div', { className: 'scale-keys' }, keys)];
}

/** Fetch the map data for one surface, and the land outline with the first of them. */
async function loadGrid(which) {
  if (grids[which]) return;
  grids[which] = 'loading';
  try {
    const [loaded, outline] = await Promise.all([fetchGrid(which), fetchLand()]);
    land = outline;
    grids[which] = loaded;
  } catch (error) {
    console.error(error);
    grids[which] = 'failed';
  }
  render();
}

function renderMap(theme) {
  const figure = figures.map;
  if (!figure) return;
  const loaded = grids[surface()];
  grid = typeof loaded === 'object' ? loaded : null;
  figure.mount.hidden = !grid;
  figure.message.hidden = Boolean(grid);
  if (!grid) {
    figure.message.textContent = loaded === 'failed' ? 'The map data didn’t load. Reload the page to try again.' : 'Loading the map…';
    figure.subtitle.textContent = '';
    figure.caption.textContent = '';
    figure.legend.replaceChildren();
    figure.root.querySelector('[data-role="download-csv"]').disabled = true;
    figure.root.querySelector('[data-role="expand"]').disabled = true;
    loadGrid(surface());
    return;
  }
  const lastYear = grid.first_year + grid.years - 1;
  const slider = byId('map-year');
  slider.min = grid.first_year;
  slider.max = lastYear;
  if (state.mapYear === null || state.mapYear < grid.first_year || state.mapYear > lastYear) state.mapYear = lastYear;
  const isTrend = state.mapShow === 'trend';
  const isDifference = state.mapData === 'difference';
  const years = mapYears();
  const values = mapValues();
  const edges = MAP_EDGES[`${state.mapShow}${isDifference ? 'Difference' : ''}`];
  const unit = isTrend ? '°C per decade' : '°C';
  const dataName = { raw: 'Unadjusted', adjusted: 'Adjusted', difference: 'Adjusted minus unadjusted' }[state.mapData];
  const when = isTrend ? `${years[0]}${EN_DASH}${years[years.length - 1]}` : String(state.mapYear);
  const reference = grid.baseline.join(EN_DASH);

  figure.values = values;
  figure.fileName = `simpletemp_map_${surface()}_${state.mapData}_${state.mapShow}_${when.replace(EN_DASH, '-')}.csv`;
  let ends;
  let missing;
  if (isTrend) {
    figure.title.textContent = isDifference ? `Difference in trend, ${when}` : `Trend, ${when}`;
    figure.subtitle.textContent = isDifference
      ? `How much faster or slower each 5° box warms in the adjusted record than in the unadjusted one over ${when}, in °C per decade.`
      : `${dataName} record: the fitted trend in each 5° box over ${when}, in °C per decade.`;
    ends = isDifference ? ['Adjusted warms less', 'Adjusted warms more'] : ['Cooling', 'Warming'];
    missing = 'Too few years of data';
  } else {
    figure.title.textContent = isDifference ? `Difference in the annual anomaly, ${when}` : `Annual anomaly, ${when}`;
    figure.subtitle.textContent = isDifference
      ? `Adjusted minus unadjusted in each 5° box for ${when}, in °C.`
      : `${dataName} record: the average of ${when} in each 5° box, as a difference from that box’s own ${reference} average, in °C.`;
    ends = isDifference ? ['Adjusted cooler', 'Adjusted warmer'] : [`Cooler than ${reference}`, `Warmer than ${reference}`];
    missing = 'No data';
  }
  figure.legend.replaceChildren(...scaleLegend(edges, theme, unit, ends, missing));

  byId('map-year-holder').hidden = isTrend;
  byId('map-year').value = state.mapYear;
  byId('map-year-value').textContent = state.mapYear;

  const number = (value) => `${formatNumber(value, 2, { sign: true })} ${unit}`;
  figure.shown = { edges, unit, ends, missing };
  figure.model = {
    lat: grid.lat,
    lon: grid.lon,
    values,
    edges,
    land: land.path,
    label: `Map of ${isTrend ? 'the trend' : 'the annual anomaly'} in each grid box, ${dataName.toLowerCase()}, ${when}.`,
    describe(box) {
      const lines = [];
      if (isTrend) {
        lines.push(isNumber(values[box]) ? `${dataName}: ${number(values[box])}` : 'Too few years of data for a trend');
      } else {
        const yearIndex = state.mapYear - grid.first_year;
        const raw = gridYear('raw', yearIndex)[box];
        const adjusted = gridYear('adjusted', yearIndex)[box];
        if (!isNumber(raw) && !isNumber(adjusted)) lines.push('No data this year');
        else {
          lines.push(`Unadjusted: ${isNumber(raw) ? number(raw) : 'no data'}`);
          lines.push(`Adjusted: ${isNumber(adjusted) ? number(adjusted) : 'no data'}`);
        }
      }
      return { title: `${boxName(grid.lat[box], grid.lon[box])}, ${when}`, lines };
    },
  };
  figure.map.update(figure.model, theme);

  // Two different measures of how full the map is: a count of boxes, and their share of the area.
  let filled = 0;
  let areaFilled = 0;
  let areaAll = 0;
  values.forEach((value, box) => {
    areaAll += grid.weight[box];
    if (isNumber(value)) {
      filled += 1;
      areaFilled += grid.weight[box];
    }
  });
  const counts = `${filled.toLocaleString('en-US')} of ${values.length.toLocaleString('en-US')} ${words().boxes}`;
  figure.caption.textContent = `${counts} ${isTrend ? `have enough years of data for a trend over ${when}` : `have data for ${when}`}. `
    + `They hold ${formatNumber((100 * areaFilled) / areaAll, 0)}% of the ${words().area} area: the map draws every box the same size, but boxes near the poles are smaller and count for less. `
    + 'Hatched boxes have no data and are left out of the averages.';
  figure.root.querySelector('[data-role="download-csv"]').disabled = false;
  figure.root.querySelector('[data-role="expand"]').disabled = false;
}

function setUpMap() {
  const root = byId('figure-map');
  const part = (role) => root.querySelector(`[data-role="${role}"]`);
  const slider = byId('map-year');
  const play = byId('map-play');
  let timer = null;

  const stop = () => {
    clearInterval(timer);
    timer = null;
    play.textContent = 'Play';
    play.setAttribute('aria-pressed', 'false');
  };

  byId('map-data').addEventListener('change', (event) => {
    state.mapData = event.target.value;
    render();
  });
  byId('map-show').addEventListener('change', (event) => {
    state.mapShow = event.target.value;
    stop();
    render();
  });
  slider.addEventListener('input', () => {
    state.mapYear = Number(slider.value);
    render();
  });
  play.addEventListener('click', () => {
    if (timer) {
      stop();
      return;
    }
    const last = Number(slider.max);
    if (state.mapYear >= last) state.mapYear = Number(slider.min);
    play.textContent = 'Pause';
    play.setAttribute('aria-pressed', 'true');
    timer = setInterval(() => {
      if (state.mapYear >= last) {
        stop();
        return;
      }
      state.mapYear += 1;
      render();
    }, 220);
  });
  part('download-csv').addEventListener('click', () => {
    const figure = figures.map;
    const lines = ['Latitude of box centre,Longitude of box centre,Value'];
    figure.values.forEach((value, box) => {
      if (isNumber(value)) lines.push(`${grid.lat[box]},${grid.lon[box]},${value.toFixed(3)}`);
    });
    saveFile(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }), figure.fileName);
  });
  part('expand').addEventListener('click', () => {
    const figure = figures.map;
    if (!figure || !figure.model) return;
    const theme = readTheme();
    const { edges, unit, ends, missing } = figure.shown;
    const [scale, keys] = scaleLegend(edges, theme, unit, ends, missing);
    openExpanded({
      title: figure.title.textContent,
      subtitle: figure.subtitle.textContent,
      scale,
      foot: [keys],
      aspect: 2,
      plotClass: 'plot map-plot',
      draw(mount) {
        createMap(mount).update(figure.model, theme);
      },
    });
  });

  // From here on every render draws the map, fetching the data of the surface on show if it has to.
  const loadMap = () => {
    const mount = element('div', { hidden: true });
    const message = element('p', { className: 'plot-message', textContent: 'Loading the map…' });
    part('plot').replaceChildren(mount, message);
    figures.map = {
      root,
      title: part('title'),
      subtitle: part('subtitle'),
      legend: part('legend'),
      caption: part('caption'),
      mount,
      message,
      map: createMap(mount),
      values: [],
      fileName: '',
      model: null,
      shown: null,
    };
    render();
  };

  // The map's data is the bulk of the page weight, so fetch it only as the reader gets near.
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        loadMap();
      }
    }, { rootMargin: '800px' });
    observer.observe(root);
  } else {
    loadMap();
  }
}

/* ---------- Rendering everything from the current settings ---------- */

function render() {
  if (!data) return;
  const theme = readTheme();
  const points = allPoints();
  const { seriesLines, differenceLines } = figureLines(theme, points);
  const period = PERIODS[state.period];
  const where = regionName();

  const sigma = state.band && state.period === 'year' && state.visible.has(RAW_ID)
    ? { [RAW_ID]: data.uncertainty[state.region].raw }
    : null;
  const seriesModel = buildModel(seriesLines, points, {
    sigma,
    label: `Line chart of temperature anomaly for ${where}, one line per record.`,
  });
  const differenceModel = buildModel(differenceLines, points, {
    symmetric: true,
    minHalfRange: 0.25,
    label: `Line chart of each record minus the unadjusted record for ${where}.`,
  });

  for (const node of document.querySelectorAll('#the-data [data-surface]')) node.hidden = node.dataset.surface !== surface();
  renderHeadline(points, theme);

  const series = figures.series;
  // The bar above the chart on a phone already says where and when.
  series.subtitle.replaceChildren(
    element('span', { className: 'label-long', textContent: `${where}, ${rangeLabel()}. ` }),
    `Difference from the ${baselineLabel()} average, in °C. ${period.sub}`,
  );
  renderSeriesLegend(series, theme);
  renderFigure(series, seriesModel, theme, seriesLines.length ? '' : 'Turn on a line in the legend to draw it.');
  series.caption.textContent = seriesLines.length ? seriesCaption(seriesModel) : '';

  const diff = figures.difference;
  diff.subtitle.textContent = `${where}, ${rangeLabel()}, in °C. Above zero the record is warmer than the unadjusted one at that time; below zero, cooler.`;
  renderPlainLegend(diff, differenceLines);
  renderFigure(diff, differenceModel, theme, '');
  diff.caption.textContent = differenceCaption(differenceModel);

  renderSurfaces(points, theme);
  renderNumbers(seriesModel);
  renderSoFar(theme);
  renderCoverage(theme);
  renderLatitude(theme);
  renderMap(theme);
  syncControls();
  writeUrl();
  if (anchor) anchor.scrollIntoView();
}

/* ---------- Controls ---------- */

function syncControls() {
  const last = lastYearFor(state.period);
  for (const button of document.querySelectorAll('[data-choose-surface]')) {
    button.setAttribute('aria-pressed', String(button.dataset.chooseSurface === surface()));
  }
  // The list of regions is the list for the surface on show.
  const places = byId('region');
  if (places.dataset.listFor !== surface()) {
    places.dataset.listFor = surface();
    places.replaceChildren(...data.regions
      .filter((region) => region.surface === surface())
      .map((region) => element('option', { value: region.id, textContent: region.name })));
  }
  places.value = state.region;
  byId('period').value = state.period;
  byId('from-year').value = state.from;
  byId('to-year').value = state.to;
  byId('to-year').max = last;
  byId('from-year').max = last;
  byId('baseline').value = state.baseline.join('-');
  byId('smoothing').value = String(state.smoothing);
  byId('show-annual').checked = state.annual;
  byId('show-annual-label').textContent = PERIODS[state.period].valuesLabel;
  byId('show-trend').checked = state.trend;
  byId('map-data').value = state.mapData;
  byId('map-show').value = state.mapShow;

  const band = byId('show-band');
  const bandAvailable = state.period === 'year';
  band.disabled = !bandAvailable;
  band.checked = state.band && bandAvailable;
  byId('show-band-holder').title = bandAvailable
    ? 'Shade how far off the unadjusted line could be because of places with no observations'
    : 'Only worked out for yearly averages';

  for (const button of document.querySelectorAll('.presets button')) {
    const from = button.dataset.from === 'all' ? firstYear() : Number(button.dataset.from);
    button.setAttribute('aria-pressed', String(state.from === from && state.to === last));
  }

  // What the charts are showing, in a line: the place, the years, and whatever is not as the page opens.
  const extras = [];
  if (state.period !== 'year') extras.push(PERIODS[state.period].phrase);
  if (state.smoothing > 0) extras.push(`${state.smoothing}-year average`);
  if (state.baseline.join('-') !== '1961-1990') extras.push(`from ${baselineLabel()}`);
  byId('settings-summary').textContent = [regionName(), rangeLabel(), ...extras].join(' \u00b7 ');
}

function setUpControls() {
  const message = byId('controls-message');
  const fromInput = byId('from-year');
  const toInput = byId('to-year');
  fromInput.min = firstYear();
  toInput.min = firstYear();

  for (const button of document.querySelectorAll('[data-choose-surface]')) {
    button.addEventListener('click', () => {
      // Switching surface keeps the region if the new surface has the same
      // stretch of latitude; otherwise it opens on its first region, the global one.
      if (button.dataset.chooseSurface !== surface()) {
        const there = data.regions.filter((region) => region.surface === button.dataset.chooseSurface);
        state.region = (there.find((region) => region.band === currentRegion().band) || there[0]).id;
      }
      render();
    });
  }
  byId('region').addEventListener('change', (event) => {
    state.region = event.target.value;
    render();
  });
  byId('period').addEventListener('change', (event) => {
    // Keep "up to the present" meaning the present when the last available year changes.
    const wasAtEnd = state.to === lastYearFor(state.period);
    state.period = event.target.value;
    const last = lastYearFor(state.period);
    if (wasAtEnd || state.to > last) state.to = last;
    if (state.to - state.from < 2) state.from = Math.max(firstYear(), state.to - 2);
    render();
  });

  const applyYears = () => {
    const last = lastYearFor(state.period);
    const from = Math.round(Number(fromInput.value));
    const to = Math.round(Number(toInput.value));
    const valid = fromInput.value !== '' && toInput.value !== ''
      && from >= firstYear() && to <= last && to - from >= 2;
    if (valid) {
      state.from = from;
      state.to = to;
      message.textContent = '';
    } else {
      message.textContent = `Pick a first and last year between ${firstYear()} and ${last}, at least two years apart.`;
    }
    render();
  };
  fromInput.addEventListener('change', applyYears);
  toInput.addEventListener('change', applyYears);
  byId('controls').addEventListener('submit', (event) => event.preventDefault());

  for (const button of document.querySelectorAll('.presets button')) {
    button.addEventListener('click', () => {
      state.from = button.dataset.from === 'all' ? firstYear() : Number(button.dataset.from);
      state.to = lastYearFor(state.period);
      message.textContent = '';
      render();
    });
  }

  byId('baseline').addEventListener('change', (event) => {
    state.baseline = event.target.value.split('-').map(Number);
    render();
  });
  byId('smoothing').addEventListener('change', (event) => {
    state.smoothing = Number(event.target.value);
    render();
  });
  byId('show-annual').addEventListener('change', (event) => {
    state.annual = event.target.checked;
    render();
  });
  byId('show-trend').addEventListener('change', (event) => {
    state.trend = event.target.checked;
    render();
  });
  byId('show-band').addEventListener('change', (event) => {
    state.band = event.target.checked;
    render();
  });

  // On a phone the settings open in a sheet over the charts, which redraw behind it.
  const sheet = createSheet({ id: 'settings-sheet', title: 'What the charts show' });
  const opener = byId('open-settings');
  opener.addEventListener('click', () => {
    if (!sheet.open(byId('controls'), opener)) byId('controls').scrollIntoView();
  });

  const copy = byId('copy-link');
  copy.addEventListener('click', async () => {
    let done = false;
    try {
      await navigator.clipboard.writeText(window.location.href);
      done = true;
    } catch (error) {
      // No clipboard access (an insecure page or a refused permission): the address bar still has the link.
    }
    copy.textContent = done ? 'Link copied' : 'Copy the address from the address bar';
    setTimeout(() => {
      copy.textContent = 'Copy link to this view';
    }, 2500);
  });
}

function setUpTheme() {
  const button = byId('theme-toggle');
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => {
    const chosen = document.documentElement.dataset.theme;
    return chosen ? chosen === 'dark' : media.matches;
  };
  const label = () => {
    button.textContent = isDark() ? 'Light mode' : 'Dark mode';
  };
  const redraw = () => {
    label();
    render();
    if (explainer) explainer.render();
    if (lab) lab.render();
  };
  button.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch (error) {
      // Private browsing can refuse storage; the choice still holds for this visit.
    }
    redraw();
  });
  media.addEventListener('change', redraw);
  label();
}

/* ---------- The four views: the data, the Lab, the walkthrough and About ---------- */

// Which view is on show is held in the address, after the #. "#lab" opens the
// Lab and "#lab-baseline" opens it at one experiment; "#how-it-works" opens the
// walkthrough and "#idea-trend" opens it at one idea; "#about" opens About.
// Anything else is the data, whose own sections ("#q-method") scroll into view.
const VIEWS = {
  data: { id: 'the-data', title: null },
  lab: { id: 'lab', title: 'The Lab: experiments on the temperature record | simpleTemp' },
  explain: { id: 'how-it-works', title: 'From local weather to a global temperature record | simpleTemp' },
  about: { id: 'about', title: 'About simpleTemp' },
};

/** What the Lab and the walkthrough need from the page that hosts them. */
const pageHost = {
  data: () => data,
  failed: () => dataFailed,
  grid: fetchGrid,
  land: fetchLand,
  labData: fetchLabData,
  surfaces: SURFACES,
  params: {
    get: (key) => (labParams.has(key) ? labParams.get(key) : null),
    /** Remember a Lab setting in the address; a value equal to `fallback` is left out. */
    set(key, value, fallback) {
      if (String(value) === String(fallback)) labParams.delete(key);
      else labParams.set(key, String(value));
      if (data) writeUrl();
    },
  },
};

/**
 * How far the reader has got through the walkthrough, kept on their device so
 * that a second visit can pick up where the first one stopped. A lesson is
 * finished when its figure has been stepped to the end.
 */
function readingProgress(root) {
  const KEY = 'walkthrough';
  const lessons = [...root.querySelectorAll('.idea[data-nav]')];
  const known = new Set(lessons.map((lesson) => lesson.id));
  let saved = { done: [], last: null };
  try {
    const stored = JSON.parse(localStorage.getItem(KEY));
    if (stored && Array.isArray(stored.done)) {
      saved = { done: stored.done.filter((id) => known.has(id)), last: known.has(stored.last) ? stored.last : null };
    }
  } catch (error) {
    // No storage, or something else's data under the key: start afresh.
  }
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch (error) {
      // Private browsing can refuse storage; the progress still holds for this visit.
    }
  };

  let chapters = null;
  const note = byId('resume');
  // Offer the way back in once, when the page opens, to a reader who left part-way.
  const offer = () => {
    if (!saved.done.length) return;
    const next = lessons.find((lesson) => !saved.done.includes(lesson.id));
    const again = element('button', { type: 'button', className: 'step-quiet', textContent: 'Start over' });
    again.addEventListener('click', () => {
      saved = { done: [], last: null };
      save();
      chapters?.setDone([]);
      note.hidden = true;
    });
    note.replaceChildren(...(next
      ? [
        `You have finished ${saved.done.length} of the ${lessons.length} lessons on this device. `,
        element('a', { href: `#${next.id}`, textContent: `Continue with \u201c${next.dataset.nav}\u201d` }),
      ]
      : [`You have finished all ${lessons.length} lessons on this device.`]), again);
    note.hidden = false;
  };
  offer();

  /** The lesson holding `node` has been stepped through to its end. */
  const finish = (node) => {
    const lesson = node.closest('.idea[data-nav]');
    if (!lesson || saved.done.includes(lesson.id)) return;
    saved.done.push(lesson.id);
    save();
    chapters?.setDone(saved.done);
  };
  return {
    attach(list) {
      chapters = list;
      chapters.setDone(saved.done);
    },
    finish,
    visit(section) {
      if (!section || !known.has(section.id)) return;
      // A lesson with nothing to step through is finished by being read.
      if (!section.querySelector('.steps')) finish(section);
      if (saved.last === section.id) return;
      saved.last = section.id;
      save();
    },
  };
}

function setUpViews() {
  const links = [...document.querySelectorAll('.views a')];
  VIEWS.data.title = document.title;
  const roots = Object.fromEntries(Object.entries(VIEWS).map(([name, view]) => [name, byId(view.id)]));
  let building = { lab: null, explain: null };
  let chapters = {};
  let showing = null;

  const show = (scroll = true) => {
    // getElementById takes any text, so a mistyped address simply finds nothing.
    const target = byId(window.location.hash.slice(1));
    const name = Object.keys(roots).find((key) => target && roots[key].contains(target)) || 'data';
    const changed = name !== showing;
    showing = name;
    for (const [key, root] of Object.entries(roots)) root.hidden = key !== name;
    document.title = VIEWS[name].title;
    for (const link of links) {
      if (link.dataset.view === name) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }

    const settle = () => {
      if (!scroll) return;
      if (!target || target === roots[name]) {
        if (changed) window.scrollTo(0, 0);
      } else {
        // A note that is folded under its heading opens when a link asks for it.
        reveal(target);
        target.scrollIntoView();
      }
      chapters[name]?.refresh();
    };

    // The Lab and the walkthrough are only fetched and drawn when someone opens them.
    if (name === 'explain') {
      building.explain ??= import('./explain.js').then((module) => {
        const progress = readingProgress(roots.explain);
        explainer = module.createExplainer(roots.explain, { ...pageHost, onDone: progress.finish });
        chapters.explain = createChapters(byId('explain-nav'), roots.explain, {
          label: 'Contents', noun: 'Lesson', home: 'how-it-works', onChange: progress.visit,
        });
        progress.attach(chapters.explain);
      });
      // The examples change the height of the page, so find the place once they are drawn.
      building.explain.then(settle).catch((error) => console.error(error));
    } else if (name === 'lab') {
      building.lab ??= import('./lab.js').then((module) => {
        lab = module.createLab(roots.lab, pageHost);
        chapters.lab = createChapters(byId('lab-nav'), roots.lab, { label: 'Experiments', noun: 'Experiment', home: 'lab' });
      });
      building.lab.then(() => {
        lab.render();
        settle();
      }).catch((error) => console.error(error));
    } else {
      if (name === 'data' && changed) render();
      settle();
    }
  };

  // Going back to the data keeps its settings, which are in the address before the #.
  for (const link of document.querySelectorAll('a[data-view="data"]')) {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      if (window.location.hash) window.history.pushState(null, '', `${window.location.pathname}${window.location.search}`);
      show();
      window.scrollTo(0, 0);
    });
  }
  // A link that carries settings for the data or the Lab, such as "./?region=ocean"
  // or "./?lfrom=1998&lto=2012#lab-interval", applies them without loading the page again.
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="./?"]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || !data) return;
    event.preventDefault();
    const url = new URL(link.href);
    // The link's settings are laid over the ones already chosen; the rest stay as they are.
    const merged = new URLSearchParams(window.location.search);
    for (const [key, value] of url.searchParams) merged.set(key, value);
    const query = merged.toString().replace(/%2C/g, ',');
    window.history.pushState(null, '', `${url.pathname}?${query}${url.hash}`);
    resetState();
    readUrl();
    render();
    if (lab) lab.readSettings();
    show();
    if (!url.hash) window.scrollTo(0, 0);
  });
  window.addEventListener('hashchange', () => show());
  // Going back or forward can land on an address with other settings in it.
  let lastSearch = window.location.search;
  window.addEventListener('popstate', () => {
    if (data && window.location.search !== lastSearch) {
      resetState();
      readUrl();
      render();
      if (lab) lab.readSettings();
    }
    lastSearch = window.location.search;
    show();
  });
  show();
}

/* ---------- The address holds the settings, so a copied link reopens them ---------- */

function writeUrl() {
  const params = new URLSearchParams();
  const set = (key, value, fallback) => {
    if (String(value) !== String(fallback)) params.set(key, value);
  };
  set('region', state.region, DEFAULT_REGION);
  set('period', state.period, 'year');
  set('from', state.from, firstYear());
  // Leaving out "to" means "up to the newest year", so an old link stays current.
  set('to', state.to, lastYearFor(state.period));
  set('baseline', state.baseline.join('-'), '1961-1990');
  set('smoothing', state.smoothing, 0);
  set('values', state.annual ? 1 : 0, 1);
  set('trend', state.trend ? 1 : 0, 0);
  set('band', state.band ? 1 : 0, 0);
  const visible = [...new Set(data.series.map((series) => series.id))].filter((id) => state.visible.has(id));
  set('series', visible.join(',') || 'none', DEFAULT_VISIBLE.join(','));
  set('map', state.mapData, 'raw');
  set('mapshow', state.mapShow, 'anomaly');
  if (state.mapYear !== null) set('mapyear', state.mapYear, data.last_complete_year);
  for (const key of LAB_KEYS) {
    if (labParams.has(key)) params.set(key, labParams.get(key));
  }
  const query = params.toString().replace(/%2C/g, ',');
  const next = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(null, '', next);
  }
}

function resetState() {
  Object.assign(state, {
    region: DEFAULT_REGION, period: 'year', baseline: [1961, 1990], smoothing: 0, annual: true, trend: false, band: false,
    visible: new Set(DEFAULT_VISIBLE), mapData: 'raw', mapShow: 'anomaly', mapYear: null,
  });
  labParams.clear();
}

/** Apply the settings in the address, ignoring anything that isn't a valid choice. */
function readUrl() {
  const params = new URLSearchParams(window.location.search);
  const choice = (key, allowed) => (allowed.includes(params.get(key)) ? params.get(key) : null);
  const flag = (key) => (params.has(key) ? params.get(key) === '1' : null);

  state.region = choice('region', data.regions.map((region) => region.id)) || state.region;
  state.period = choice('period', Object.keys(PERIODS)) || state.period;
  const baseline = choice('baseline', ['1951-1980', '1961-1990', '1991-2020']);
  if (baseline) state.baseline = baseline.split('-').map(Number);
  state.smoothing = Number(choice('smoothing', ['0', '5', '10', '20']) || state.smoothing);
  if (flag('values') !== null) state.annual = flag('values');
  if (flag('trend') !== null) state.trend = flag('trend');
  if (flag('band') !== null) state.band = flag('band');
  if (params.has('series')) {
    const known = data.series.map((series) => series.id);
    state.visible = new Set(params.get('series').split(',').filter((id) => known.includes(id)));
  }
  state.mapData = choice('map', ['raw', 'adjusted', 'difference']) || state.mapData;
  state.mapShow = choice('mapshow', ['anomaly', 'trend']) || state.mapShow;

  const last = lastYearFor(state.period);
  const year = (key) => (/^\d{4}$/.test(params.get(key) || '') ? Number(params.get(key)) : null);
  const from = year('from') ?? firstYear();
  const to = year('to') ?? last;
  if (from >= firstYear() && to <= last && to - from >= 2) {
    state.from = from;
    state.to = to;
  } else {
    state.from = firstYear();
    state.to = last;
  }
  const mapYear = year('mapyear');
  if (mapYear !== null && mapYear >= firstYear() && mapYear <= data.last_complete_year) state.mapYear = mapYear;
  for (const key of LAB_KEYS) {
    if (params.has(key)) labParams.set(key, params.get(key));
  }
}

/* ---------- Downloads ---------- */

function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = element('a', { href: url, download: name });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileName(figure, extension) {
  const period = state.period === 'year' ? '' : `_${state.period}`;
  return `${figure.fileStem}_${state.region}${period}_${state.from}-${state.to}_baseline-${state.baseline.join('-')}.${extension}`;
}

function downloadCsv(figure) {
  const model = figure.model;
  const quote = (text) => `"${String(text).replace(/"/g, '""')}"`;
  const lines = [[pointHeading(), ...model.table.map((line) => quote(`${line.name} (deg C vs ${state.baseline.join('-')})`))].join(',')];
  model.keys.forEach((key, i) => {
    lines.push([key, ...model.table.map((line) => (isNumber(line.values[i]) ? line.values[i].toFixed(3) : ''))].join(','));
  });
  saveFile(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }), fileName(figure, 'csv'));
}

async function downloadPng(figure) {
  const model = figure.model;
  // Each archive once, however many of the lines draw on it.
  const used = seriesHere()
    .filter((series) => model.table.some((line) => line.id === series.id) || series.id === RAW_ID)
    .map((series) => series.credit).join('; ');
  const credits = ['NOAA GHCN-Monthly v4', 'Met Office HadSST4', 'NOAA ICOADS', 'NASA GISTEMP v4', 'HadCRUT5', 'CRUTEM5']
    .filter((archive) => used.includes(archive));
  const blob = await chartToPng({
    title: figure.title,
    subtitle: `${figure.subtitle.textContent}${model.readoutNote ? ` Showing the ${model.readoutNote}.` : ''}`,
    legend: model.table,
    // The names are in the legend above the plot, so the picture does not repeat them at the line ends.
    model: { ...model, endLabels: [] },
    footnotes: [`Sources: ${credits.join('; ')}.`, SITE],
  }, readTheme());
  saveFile(blob, fileName(figure, 'png'));
}

/* ---------- Start ---------- */

function renderSources() {
  const sources = byId('sources');
  sources.append('Data: ');
  // One link per archive, however many of the lines draw on it.
  const archives = [
    ['ncei.noaa.gov', 'NOAA GHCN-Monthly v4'],
    ['metoffice.gov.uk', 'Met Office HadSST4'],
    ['psl.noaa.gov', 'NOAA ICOADS'],
    ['giss.nasa.gov', 'NASA GISTEMP v4'],
    ['crudata.uea.ac.uk', 'HadCRUT5 and CRUTEM5'],
  ];
  let first = true;
  for (const [host, name] of archives) {
    const series = data.series.find((each) => each.url.includes(host));
    if (!series) continue;
    if (!first) sources.append('; ');
    first = false;
    sources.append(element('a', { href: series.url, textContent: name }));
  }
  sources.append('. Land outline: Natural Earth.');

  const count = (n) => n.toLocaleString('en-US');
  const updated = new Date(`${data.updated}T00:00:00Z`).toLocaleDateString('en-US', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const release = data.ghcn_version ? ` GHCN release ${data.ghcn_version.replace(/^ghcnm\./, '')}; ${data.hadsst_version}.` : '';
  byId('updated').textContent = `The data on this site was last updated on ${updated} and refreshes monthly.${release}`;

  const landSummary = data.summary.land.raw;
  byId('matched-note').textContent = `On land that leaves ${count(landSummary.values_used)} monthly values from ${count(landSummary.stations_used)} stations; `
    + `${count(landSummary.values_unmatched)} unadjusted values with no adjusted counterpart are set aside, as are the ${count(landSummary.values_failing_qc)} that failed NOAA’s quality checks.`;
  const check = data.validation.ocean.all_boxes;
  const sea = data.summary.ocean.recon;
  byId('validation-note').textContent = `As a check on the sea surface, the unadjusted record is also rebuilt from a separate archive, NOAA’s ICOADS, with this site’s own method: `
    + `${count(sea.boxes_used)} boxes of ocean 2° on a side, each treated as a station. Over ${check.years} years the two versions of the global ocean average differ by `
    + `${formatNumber(check.rms, 2)}${DEGREES} from year to year (root mean square) and correlate at ${formatNumber(check.correlation, 3)}. The data refresh stops if they drift apart. `
    + 'That reconstruction is the dashed line offered under “Compare with” in the first chart’s legend.';
}

async function start() {
  setUpTheme();
  setUpFolds();
  nudgeRanges();
  tuckOnScroll(document.querySelector('.views'));
  setUpViews();
  try {
    const response = await fetch('data/temperature.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    console.error(error);
    dataFailed = true;
    if (explainer) explainer.render();
    if (lab) lab.render();
    document.querySelector('#figure-series .plot-message').textContent =
      'The temperature data didn’t load. Reload the page to try again.';
    for (const id of ['controls', 'detail', 'q-adjustments', 'q-map', 'q-coverage']) byId(id).hidden = true;
    return;
  }

  readUrl();
  // A link that uses the less common settings opens with them on show.
  byId('more-options').open = state.period !== 'year' || state.smoothing > 0 || !state.annual || state.trend || state.band
    || state.baseline.join('-') !== '1961-1990' || state.to !== lastYearFor(state.period)
    || ![firstYear(), 1950, 1980].includes(state.from);
  setUpFigure('series', {
    label: 'Line chart of temperature anomaly for each record.',
    title: 'Temperature change from unadjusted and adjusted observations',
    fileStem: 'simpletemp_anomaly',
  });
  setUpFigure('difference', {
    label: 'Line chart of each record minus the unadjusted record.',
    title: 'Each record minus the unadjusted one',
    fileStem: 'simpletemp_minus-unadjusted',
  });
  setUpSurfaces();
  setUpCoverage();
  setUpLatitude();
  setUpControls();
  setUpMap();
  renderSources();
  const target = byId(window.location.hash.slice(1));
  if (target && target.id !== 'the-data' && byId('the-data').contains(target)) {
    anchor = target;
    const release = () => {
      anchor = null;
    };
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(type, release, { once: true, passive: true });
    setTimeout(release, 5000);
  }
  render();
  if (explainer) explainer.render();
  if (lab) {
    lab.readSettings();
    lab.render();
  }
}

start();
