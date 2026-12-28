import { chartToPng, createChart, formatNumber, readTheme } from './chart.js';
import { boxName, createMap } from './map.js';
import {
  correlation, describe, difference, isNumber, linearTrend, movingAverage, periodMeans, rebaselineMonthly, yearToDate,
} from './stats.js';

const RAW_ID = 'raw';
const ADJUSTED_ID = 'adjusted';
const EN_DASH = '\u2013';
const PLUS_MINUS = '\u00b1';
const SITE = 'simpletemp.alanjones.dev';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

// How the monthly data is reduced to the points on the charts.
const PERIODS = {
  year: { months: ALL_MONTHS, noun: 'year', valuesLabel: 'Yearly values', phrase: 'yearly averages', sub: 'One point per year.' },
  month: { noun: 'month', valuesLabel: 'Monthly values', phrase: 'monthly values', sub: 'One point per month.' },
  djf: { months: [12, 1, 2], previous: [12], noun: 'year', valuesLabel: 'Seasonal values', phrase: `December${EN_DASH}February averages`, sub: `One point per year, December to February only.` },
  mam: { months: [3, 4, 5], noun: 'year', valuesLabel: 'Seasonal values', phrase: `March${EN_DASH}May averages`, sub: 'One point per year, March to May only.' },
  jja: { months: [6, 7, 8], noun: 'year', valuesLabel: 'Seasonal values', phrase: `June${EN_DASH}August averages`, sub: 'One point per year, June to August only.' },
  son: { months: [9, 10, 11], noun: 'year', valuesLabel: 'Seasonal values', phrase: `September${EN_DASH}November averages`, sub: 'One point per year, September to November only.' },
};

// How a sentence refers to each line.
const NOUNS = {
  raw: 'the raw readings',
  adjusted: 'the adjusted readings',
  giss: 'NASA\u2019s record',
  crutem: 'the UK record',
};
const nounFor = (line) => NOUNS[line.id] || line.name;

// The page has three views: land and ocean combined, which it opens on, the
// land only and the ocean only. Each has its own places, lines and map data;
// these are the files and the wording that differ.
const whole = (value) => Math.round(value).toLocaleString('en-US');
const SURFACES = {
  combined: {
    gridFile: 'data/grid-combined.json',
    area: 'land and ocean',
    place: (name) => `${name}, land and ocean`,
    adjustedNote: 'After NOAA’s corrections on land and the UK Met Office’s at sea.',
    bandCaption: 'The shaded band shows how far off the raw line could be because parts of the world have no readings.',
    bandTitle: 'Shade how far off the raw line could be because parts of the world have no readings',
    coverageSubtitle: 'The world is divided into 5° boxes; a box counts as covered when a weather station, ship or buoy in it reports.',
    coveredHeading: 'Area covered',
    coveredName: 'Area covered',
    coverageNow: (year, count, percent) => `In ${year}, readings covered ${percent}% of the world here.`,
    coverageRule: () => 'The land-only and ocean-only views count the stations and the readings at sea.',
    boxes: 'boxes',
    mapKey: 'Land with no readings',
    mapEmpty: 'Boxes with no readings stay empty rather than being estimated from their neighbours.',
  },
  land: {
    gridFile: 'data/grid.json',
    area: 'land',
    place: (name) => name,
    coveredHeading: 'Land area covered',
    coveredName: 'Land covered',
    boxes: 'land boxes',
    adjustedNote: 'The same stations after NOAA’s corrections.',
    bandCaption: 'The shaded band shows how far off the raw line could be because parts of the land have no weather stations.',
    bandTitle: 'Shade how far off the raw line could be because parts of the land have no stations',
    coverageSubtitle: 'The land is divided into 5° boxes; a box counts as covered when at least one station in it reports.',
    countHeading: 'Stations reporting',
    countName: 'Stations',
    countLabel: 'Line chart of the number of stations reporting, by year.',
    coverageNow: (year, count, percent) => `In ${year}, ${whole(count)} stations covered ${percent}% of the land here.`,
    coverageRule: (baseline) => `A station is only counted if it has enough readings in ${baseline} to be compared with itself.`,
    mapKey: 'Land with no readings',
    mapEmpty: 'Boxes with no stations stay empty rather than being estimated from their neighbours.',
  },
  ocean: {
    gridFile: 'data/grid-ocean.json',
    area: 'ocean',
    place: (name) => name,
    coveredHeading: 'Ocean area covered',
    coveredName: 'Ocean covered',
    boxes: 'ocean boxes',
    adjustedNote: 'The UK Met Office’s record, after its corrections.',
    bandCaption: 'The shaded band shows how far off the raw line could be because parts of the ocean have no readings.',
    bandTitle: 'Shade how far off the raw line could be because parts of the ocean have no readings',
    coverageSubtitle: 'The ocean is divided into 5° boxes; a box counts as covered when there is a reading anywhere in it.',
    countHeading: '2° boxes with readings',
    countName: '2° boxes',
    countLabel: 'Line chart of the number of 2° boxes of ocean with readings, by year.',
    coverageNow: (year, count, percent) => `In ${year}, readings in ${whole(count)} boxes 2° on a side covered ${percent}% of the ocean here.`,
    coverageRule: (baseline) => `A 2° box is only counted if it has enough readings in ${baseline} to be compared with itself.`,
    mapKey: 'Land',
    mapEmpty: 'Boxes with no readings stay empty rather than being estimated from their neighbours.',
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

// The raw and the adjusted line are the comparison the page is about, so they
// start switched on; the published records are one click away in the legend.
const DEFAULT_VISIBLE = [RAW_ID, ADJUSTED_ID];

const DEFAULT_REGION = 'combined';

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

let data = null;
let dataFailed = false;
let explainer = null; // the examples on the "How it works" tab, once it has been opened
let grid = null;      // the map data of the view on show, once it has loaded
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

/* ---------- What the data covers ---------- */

const firstYear = () => data.first_year;
/** Year of the newest month in the file; later than the last complete year for most of the year. */
const newestYear = () => data.first_year + Math.floor((data.months - 1) / 12);
/** Calendar-year averages stop at the last complete year; months and seasons run to the newest month. */
const lastYearFor = (period) => (period === 'year' ? data.last_complete_year : newestYear());
const currentRegion = () => data.regions.find((region) => region.id === state.region);
/** 'combined', 'land' or 'ocean': which of the three views the chosen place belongs to. */
const surface = () => currentRegion().surface;
const words = () => SURFACES[surface()];
/** The place as a caption names it, which for the combined view says that it is land and ocean. */
const regionName = () => words().place(currentRegion().name);
const seriesHere = () => data.series.filter((series) => series.surface === surface()
  && (!series.regions || series.regions.includes(state.region)));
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
function periodValues(seriesId, points) {
  const monthly = rebaselineMonthly(data.monthly[state.region][seriesId], firstYear(), state.baseline);
  if (state.period === 'month') return points.xs.map((_, i) => (isNumber(monthly[i]) ? monthly[i] : null));
  const period = PERIODS[state.period];
  return periodMeans(monthly, points.xs.length, period.months, period.previous);
}

/** The lines each figure is about, as full-length series on the chosen baseline. */
function figureLines(theme, points) {
  const based = {};
  for (const series of seriesHere()) based[series.id] = periodValues(series.id, points);

  const seriesLines = shownHere().map((series) => ({
    id: series.id,
    name: series.name,
    shortName: series.short,
    color: theme.series[series.id],
    values: based[series.id],
  }));

  const rawShown = state.visible.has(RAW_ID);
  const differenceLines = shownHere()
    .filter((series) => series.id !== RAW_ID && rawShown)
    .map((series) => ({
      id: series.id,
      name: `Raw minus ${series.short}`,
      shortName: series.short,
      color: theme.series[series.id],
      values: difference(based[RAW_ID], based[series.id]),
    }));

  return { based, seriesLines, differenceLines };
}

/** Cut the lines to the selected years and add the overlays that are switched on. */
function buildModel(lines, points, options = {}) {
  const start = (state.from - firstYear()) * points.perYear;
  let end = (state.to - firstYear() + 1) * points.perYear;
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
    // Smooth over the full record, then cut, so the window can reach outside the selection.
    const smooth = window > 0 ? movingAverage(line.values, window).slice(start, end) : null;
    const fit = linearTrend(xs, values);
    const trend = state.trend && fit
      ? xs.map((x) => (x >= fit.firstYear && x <= fit.lastYear ? fit.at(x) : null))
      : null;

    if (state.annual) layers.push({ id: line.id, color: line.color, kind: 'annual', values, faded: overlayOn });
    if (smooth) layers.push({ id: line.id, color: line.color, kind: 'smooth', values: smooth });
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
    if (readout) rows.push({ id: line.id, name: line.name, color: line.color, values: readout });
    table.push({ ...line, values, fit });
  }

  let readoutNote = '';
  if (!state.annual) readoutNote = state.smoothing > 0 ? `${state.smoothing}-year average` : 'trend line';

  // Draw the first line (the raw series) last so it sits on top.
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
    pointNoun: PERIODS[state.period].noun,
    ...options,
  };
}

/* ---------- Figures ---------- */

function setUpFigure(key, { label, fileStem }) {
  const root = byId(`figure-${key}`);
  const part = (role) => root.querySelector(`[data-role="${role}"]`);
  const mount = element('div');
  const message = element('p', { className: 'plot-message', hidden: true });
  part('plot').replaceChildren(mount, message);

  const figure = {
    root,
    title: root.querySelector('h2').textContent,
    subtitle: part('subtitle'),
    legend: part('legend'),
    caption: part('caption'),
    table: part('table'),
    mount,
    message,
    chart: createChart(mount, { label }),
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

  figures[key] = figure;
}

function renderFigure(figure, model, theme, emptyMessage) {
  figure.model = model;
  const nothingToDraw = model.layers.length === 0;
  const problem = emptyMessage
    || (nothingToDraw ? 'Under More options, turn on the values, a smoothing window or the trend to draw the lines.' : '');

  figure.message.textContent = problem;
  figure.message.hidden = !problem;
  figure.mount.hidden = Boolean(problem) || figure.showTable;
  figure.table.hidden = Boolean(problem) || !figure.showTable;
  for (const button of figure.root.querySelectorAll('.figure-actions button')) button.disabled = Boolean(problem);

  if (problem) return;
  if (figure.showTable) figure.table.replaceChildren(dataTable(model));
  else figure.chart.update(model, theme);
}

function legendKey(color) {
  const key = element('span', { className: 'legend-key' });
  key.style.setProperty('--key', color);
  return key;
}

function renderSeriesLegend(figure, theme) {
  const available = seriesHere();
  const items = available.map((series, position) => {
    const shown = state.visible.has(series.id);
    const button = element('button', { type: 'button', className: 'legend-item' }, [
      legendKey(theme.series[series.id]),
      series.name,
    ]);
    button.setAttribute('aria-pressed', String(shown));
    button.title = shown ? `Hide ${series.name}` : `Show ${series.name}`;
    button.addEventListener('click', () => {
      if (shown) state.visible.delete(series.id);
      else state.visible.add(series.id);
      render();
      figure.legend.querySelectorAll('button')[position].focus();
    });
    return button;
  });
  figure.legend.replaceChildren(...items);
}

function renderDifferenceLegend(figure, lines) {
  figure.legend.replaceChildren(
    ...lines.map((line) => element('span', { className: 'legend-item' }, [legendKey(line.color), line.name])),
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

/** The short answer: how much warming each line shows, and what the adjustments add. */
function renderHeadline(based, points, theme) {
  const holder = byId('headline');
  const start = (state.from - firstYear()) * points.perYear;
  const end = (state.to - firstYear() + 1) * points.perYear;
  const xs = points.xs.slice(start, end);
  const fits = {};
  for (const id of [RAW_ID, ADJUSTED_ID]) fits[id] = linearTrend(xs, based[id].slice(start, end));
  if (!fits[RAW_ID] || !fits[ADJUSTED_ID]) {
    holder.hidden = true;
    return;
  }
  holder.hidden = false;

  // Total change along the fitted line, from the first point with data to the last.
  const change = (fit) => fit.perDecade * (fit.lastYear - fit.firstYear) / 10;
  const raw = change(fits[RAW_ID]);
  const adjusted = change(fits[ADJUSTED_ID]);
  const gap = adjusted - raw;
  const span = `${regionName()}, ${rangeLabel()}`;

  const tile = (label, color, value, note) => element('div', { className: 'tile' }, [
    element('p', { className: 'tile-label' }, [...(color ? [legendKey(color)] : []), label]),
    element('p', { className: 'tile-value', textContent: `${formatNumber(value, 2, { sign: true })} °C` }),
    element('p', { className: 'tile-note', textContent: note }),
  ]);
  byId('headline-tiles').replaceChildren(
    tile('Raw readings', theme.series[RAW_ID], raw, 'Warming with no adjustments at all.'),
    tile('Adjusted readings', theme.series[ADJUSTED_ID], adjusted, words().adjustedNote),
    tile('The difference', null, gap, gap < 0 ? 'What the adjustments take away.' : 'What the adjustments add.'),
  );

  const size = formatNumber(Math.abs(gap), 2);
  let sentence;
  if (Number(size) === 0) {
    sentence = 'The adjustments make no difference here: the raw readings show the same warming on their own.';
  } else if (raw > 0 && adjusted > 0 && gap > 0) {
    const share = Math.round((raw / adjusted) * 100);
    sentence = `About ${share}% of the warming is already there in the raw readings. The adjustments add the remaining ${size} °C.`;
  } else if (raw > 0 && adjusted > 0) {
    sentence = `Here the raw readings warm more than the adjusted ones: the adjustments take ${size} °C off the warming.`;
  } else {
    sentence = `Here the adjustments change the result by ${formatNumber(gap, 2, { sign: true })} °C.`;
  }
  byId('headline-sentence').replaceChildren(
    sentence.replace(/ °C/g, '\u00a0°C'),
    element('span', {
      className: 'fine-print',
      textContent: `${span}. Warming is the rise along a straight line drawn through the ${PERIODS[state.period].phrase}.`,
    }),
  );
}

function seriesCaption(model) {
  const sentences = [];
  const trends = model.table.filter((line) => line.fit);
  if (trends.length) {
    const each = trends.map((line) => `${nounFor(line).replace(/^the /, '')} ${formatNumber(line.fit.perDecade, 2, { sign: true })} °C`);
    sentences.push(`Change per decade over ${rangeLabel()}: ${listWithAnd(each)}.`);
  }
  if (model.bands.length) {
    sentences.push(words().bandCaption);
  }
  const missing = data.series.filter((series) => series.surface === surface() && state.visible.has(series.id)
    && series.regions && !series.regions.includes(state.region));
  if (missing.length) {
    const names = listWithAnd(missing.map(nounFor));
    sentences.push(`${names[0].toUpperCase()}${names.slice(1)} ${missing.length > 1 ? 'are' : 'is'} not published for this region.`);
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
  const sentences = model.table.map((line) => {
    const summary = describe(model.labels, line.values);
    if (!summary) return '';
    const size = formatNumber(Math.abs(summary.mean), 2);
    const average = Number(size) === 0
      ? 'the raw readings come out the same on average'
      : `the raw readings average ${size} °C ${summary.mean < 0 ? 'cooler' : 'warmer'}`;
    return `Compared with ${nounFor(line)}, ${average} over ${rangeLabel()}.`;
  });
  const adjusted = model.table.find((line) => line.id === ADJUSTED_ID);
  const change = adjusted ? drift(adjusted.values) : null;
  if (change !== null) {
    const theLine = model.table.length > 1 ? 'The raw-minus-adjusted line' : 'The line';
    if (change < -0.03) sentences.push(`${theLine} slopes down: the adjustments cool the early years compared with recent ones, which makes the warming larger.`);
    else if (change > 0.03) sentences.push(`${theLine} slopes up: the adjustments warm the early years compared with recent ones, which makes the warming smaller.`);
    else sentences.push(`${theLine} stays close to flat: the adjustments barely change the warming here.`);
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
  return element('span', { className: 'series-name' }, [legendKey(line.color), line.name]);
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
  const columns = ['Line', 'Change per decade, °C', 'Average, °C', 'Standard deviation, °C', `Coolest ${noun}`, `Warmest ${noun}`, 'Correlation with raw'];
  const raw = model.table.find((line) => line.id === RAW_ID);
  const extreme = (point) => `${formatNumber(point.value, 2, { sign: true })} (${point.year})`;

  const rows = model.table.map((line) => {
    const summary = describe(model.labels, line.values);
    const r = raw && line.id !== RAW_ID ? correlation(raw.values, line.values) : null;
    const cells = summary
      ? [
        line.fit ? trendText(line.fit, 3) : EN_DASH,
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
  note.textContent = `${regionName()}, ${PERIODS[state.period].phrase}, compared with the ${baselineLabel()} average. The ${PLUS_MINUS} is the likely range of each trend (two standard errors, widened because one ${noun} resembles the next).`;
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
      seriesName({ color: theme.series[series.id], name: series.name }),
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
    ['Line', 'Months so far', `${year}, °C`, `Same months of ${year - 1}, °C`, 'Rank since 1900', 'Warmest before this year'],
    rows,
  ));
  byId('so-far-note').textContent = `${regionName()}, compared with the ${baselineLabel()} average. Each line is compared over the months it has for ${year}, so the rows can cover different months.`;
}

/* ---------- Coverage ---------- */

function setUpCoverage() {
  const root = byId('figure-coverage');
  const part = (role) => root.querySelector(`[data-role="${role}"]`);
  const figure = {
    root,
    subtitle: part('subtitle'),
    caption: part('caption'),
    panels: part('panels'),
    countPanel: part('count-panel'),
    table: part('table'),
    percent: createChart(part('plot-percent'), { label: 'Line chart of the share of the area in grid boxes with a reading, by year.' }),
    stations: createChart(part('plot-stations'), { label: 'Line chart of the number of stations reporting, by year.' }),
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
    const { percent, stations } = figure.values;
    const lines = [`Year,${words().coveredHeading} (%)${stations ? `,${words().countHeading}` : ''}`];
    figure.years.forEach((year, i) => lines.push(`${year},${percent[i]}${stations ? `,${stations[i]}` : ''}`));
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
  // The combined view has no single count: stations on land, readings at sea.
  const stations = coverage.stations && coverage.stations.slice(start, end);
  figure.years = years;
  figure.values = { percent, stations };

  const { area, coveredHeading, coveredName, countHeading, countName, countLabel } = words();
  figure.countPanel.hidden = !stations;
  figure.subtitle.textContent = `${regionName()}. ${words().coverageSubtitle}`;
  figure.panels.hidden = figure.showTable;
  figure.table.hidden = !figure.showTable;

  const model = (name, label, values, format, tickFormat) => ({
    label,
    xs: years,
    labels: years.map(String),
    domain: [years[0], years[years.length - 1]],
    layers: [{ id: RAW_ID, color: theme.series[RAW_ID], kind: 'annual', values }],
    rows: [{ id: RAW_ID, name, color: theme.series[RAW_ID], values }],
    zeroBased: true,
    format,
    tickFormat,
  });
  if (figure.showTable) {
    figure.table.replaceChildren(simpleTable(
      ['Year', coveredHeading, ...(stations ? [countHeading] : [])],
      years.map((year, i) => [String(year), `${formatNumber(percent[i], 1)}%`, ...(stations ? [whole(stations[i])] : [])]),
    ));
  } else {
    figure.percent.update(model(
      coveredName, `Line chart of the share of the ${area} in grid boxes with a reading, by year.`,
      percent, (value) => `${formatNumber(value, 1)}%`, (tick) => `${tick}%`,
    ), theme);
    if (stations) figure.stations.update(model(countName, countLabel, stations, whole, whole), theme);
  }

  const last = years.length - 1;
  const peak = describe(years, percent).max;
  figure.caption.textContent = `${words().coverageNow(years[last], stations && stations[last], formatNumber(percent[last], 0))} `
    + `The most was ${formatNumber(peak.value, 0)}%, in ${peak.year}. ${words().coverageRule(data.station_baseline.join(EN_DASH))}`;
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

/** Per-box value for the current map settings, plus what the readout needs. */
function mapValues() {
  const boxCount = grid.lat.length;
  const pick = (yearIndex) => {
    if (state.mapData !== 'difference') return gridYear(state.mapData, yearIndex);
    return difference(gridYear('raw', yearIndex), gridYear('adjusted', yearIndex));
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

function scaleLegend(edges, theme, unit) {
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
  const noData = element('span', { className: 'scale-key' }, [element('span', { className: 'scale-swatch' }), words().mapKey]);
  noData.firstChild.style.setProperty('--swatch', theme.map.land);
  const ends = element('div', { className: 'scale-end' }, [
    element('span', { textContent: state.mapData === 'difference' ? 'Raw cooler' : 'Cooler' }),
    element('span', { textContent: unit }),
    element('span', { textContent: state.mapData === 'difference' ? 'Raw warmer' : 'Warmer' }),
  ]);
  return [element('div', {}, [ends, scale]), noData];
}

/** Fetch the map data for one view, and the land outline with the first of them. */
async function loadGrid(which) {
  if (grids[which]) return;
  grids[which] = 'loading';
  try {
    const [gridResponse, landResponse] = await Promise.all([
      fetch(SURFACES[which].gridFile),
      land ? null : fetch('data/land.json'),
    ]);
    if (!gridResponse.ok || (landResponse && !landResponse.ok)) throw new Error('map data unavailable');
    const loaded = await gridResponse.json();
    if (landResponse) land = await landResponse.json();
    loaded.parsed = { raw: [], adjusted: [] };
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
  const dataName = { raw: 'Raw readings', adjusted: 'Adjusted readings', difference: 'Raw minus adjusted' }[state.mapData];
  const when = isTrend ? `${years[0]}${EN_DASH}${years[years.length - 1]}` : String(state.mapYear);

  figure.values = values;
  figure.fileName = `simpletemp_map_${surface()}_${state.mapData}_${state.mapShow}_${when.replace(EN_DASH, '-')}.csv`;
  if (isTrend) {
    figure.subtitle.textContent = isDifference
      ? `How much faster or slower each 5° box warms in the raw readings than in the adjusted ones, ${when}, in °C per decade.`
      : `${dataName}: how fast each 5° box has warmed or cooled over ${when}, in °C per decade.`;
  } else {
    figure.subtitle.textContent = isDifference
      ? `Where the raw readings were warmer or cooler than the adjusted ones in ${when}, in °C.`
      : `${dataName} for ${when}: how much warmer or cooler each 5° box was than its own ${grid.baseline.join(EN_DASH)} average, in °C.`;
  }
  figure.legend.replaceChildren(...scaleLegend(edges, theme, unit));

  byId('map-year-holder').hidden = isTrend;
  byId('map-year').value = state.mapYear;
  byId('map-year-value').textContent = state.mapYear;

  const number = (value) => `${formatNumber(value, 2, { sign: true })} ${unit}`;
  figure.map.update({
    lat: grid.lat,
    lon: grid.lon,
    values,
    edges,
    land: land.path,
    label: `Map of ${dataName.toLowerCase()} by grid box, ${when}.`,
    describe(box) {
      const lines = [];
      if (isTrend) {
        lines.push(isNumber(values[box]) ? `${dataName}: ${number(values[box])}` : 'Too few years of readings');
      } else {
        const yearIndex = state.mapYear - grid.first_year;
        const raw = gridYear('raw', yearIndex)[box];
        const adjusted = gridYear('adjusted', yearIndex)[box];
        lines.push(isNumber(raw) ? `Raw: ${number(raw)}` : 'Raw: no readings');
        lines.push(isNumber(adjusted) ? `Adjusted: ${number(adjusted)}` : 'Adjusted: no readings');
      }
      return { title: `${boxName(grid.lat[box], grid.lon[box])}, ${when}`, lines };
    },
  }, theme);

  const filled = values.filter(isNumber).length;
  const counts = `${filled.toLocaleString('en-US')} of ${values.length.toLocaleString('en-US')} ${words().boxes}`;
  figure.caption.textContent = `${isTrend ? `${counts} have enough years of readings for ${when}` : `${counts} have readings for ${when}`}. `
    + words().mapEmpty;
  figure.root.querySelector('[data-role="download-csv"]').disabled = false;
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

  // From here on every render draws the map, fetching the data of the view on show if it has to.
  const loadMap = () => {
    const mount = element('div', { hidden: true });
    const message = element('p', { className: 'plot-message', textContent: 'Loading the map…' });
    part('plot').replaceChildren(mount, message);
    figures.map = {
      root,
      subtitle: part('subtitle'),
      legend: part('legend'),
      caption: part('caption'),
      mount,
      message,
      map: createMap(mount),
      values: [],
      fileName: '',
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
  const { based, seriesLines, differenceLines } = figureLines(theme, points);
  const period = PERIODS[state.period];
  const where = regionName();

  const sigma = state.band && state.period === 'year' && state.visible.has(RAW_ID)
    ? { [RAW_ID]: data.uncertainty[state.region].raw }
    : null;
  const seriesModel = buildModel(seriesLines, points, {
    sigma,
    label: `Line chart of ${words().area} temperature anomaly for ${where}, one line per series.`,
  });
  const differenceModel = buildModel(differenceLines, points, {
    symmetric: true,
    minHalfRange: 0.25,
    label: `Line chart of the raw series minus each adjusted record for ${where}.`,
  });

  for (const node of document.querySelectorAll('[data-surface]')) node.hidden = node.dataset.surface !== surface();
  renderHeadline(based, points, theme);

  const series = figures.series;
  series.subtitle.textContent = `${where}. How much warmer or cooler than the ${baselineLabel()} average, in °C. ${period.sub}`;
  renderSeriesLegend(series, theme);
  renderFigure(series, seriesModel, theme, seriesLines.length ? '' : 'Turn on a line in the legend to draw it.');
  series.caption.textContent = seriesLines.length ? seriesCaption(seriesModel) : '';

  const diff = figures.difference;
  diff.subtitle.textContent = `${where}. Raw minus adjusted, in °C. Above the zero line the raw readings are warmer; below it, cooler.`;
  renderDifferenceLegend(diff, differenceLines);
  let missing = '';
  if (!state.visible.has(RAW_ID)) missing = 'Turn the raw readings back on in the first chart’s legend to see this comparison.';
  else if (differenceLines.length === 0) missing = 'Turn on the adjusted readings in the first chart’s legend to see this comparison.';
  renderFigure(diff, differenceModel, theme, missing);
  diff.caption.textContent = missing ? '' : differenceCaption(differenceModel);

  renderNumbers(seriesModel);
  renderSoFar(theme);
  renderCoverage(theme);
  renderMap(theme);
  syncControls();
  writeUrl();
}

/* ---------- Controls ---------- */

function syncControls() {
  const last = lastYearFor(state.period);
  for (const button of document.querySelectorAll('[data-choose-surface]')) {
    button.setAttribute('aria-pressed', String(button.dataset.chooseSurface === surface()));
  }
  // The list of places is the list for the view on show.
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
    ? words().bandTitle
    : 'Only worked out for yearly averages';

  for (const button of document.querySelectorAll('.presets button')) {
    const from = button.dataset.from === 'all' ? firstYear() : Number(button.dataset.from);
    button.setAttribute('aria-pressed', String(state.from === from && state.to === last));
  }
}

function setUpControls() {
  const message = byId('controls-message');
  const fromInput = byId('from-year');
  const toInput = byId('to-year');
  fromInput.min = firstYear();
  toInput.min = firstYear();

  for (const button of document.querySelectorAll('[data-choose-surface]')) {
    button.addEventListener('click', () => {
      // Switching view keeps the place if the new view has the same stretch
      // of latitude; otherwise it opens on its first place, the global one.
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
  button.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch (error) {
      // Private browsing can refuse storage; the choice still holds for this visit.
    }
    label();
    render();
    if (explainer) explainer.render();
  });
  media.addEventListener('change', () => {
    label();
    render();
    if (explainer) explainer.render();
  });
  label();
}

/* ---------- The two tabs: the data, and how it works ---------- */

// Which tab is on show is held in the address, after the #. "#how-it-works"
// opens the explanations and "#idea-trend" opens them at one idea; anything
// else is the data.
function setUpTabs() {
  const explain = byId('how-it-works');
  const links = [...document.querySelectorAll('.views a')];
  const toData = document.querySelectorAll('a[data-view="data"]');
  const titles = { data: document.title, explain: 'How it works: anomalies, baselines, grid boxes and adjustments | simpleTemp' };
  let building = null;

  const show = () => {
    // getElementById takes any text, so a mistyped address simply finds nothing.
    const target = byId(window.location.hash.slice(1));
    const explaining = Boolean(target) && explain.contains(target);
    explain.hidden = !explaining;
    byId('the-data').hidden = explaining;
    document.title = titles[explaining ? 'explain' : 'data'];
    for (const link of links) {
      if ((link.dataset.view === 'explain') === explaining) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (!explaining) return;

    // The examples are only fetched and drawn when someone opens the tab.
    building ??= import('./explain.js').then((module) => {
      explainer = module.createExplainer(explain, { data: () => data, failed: () => dataFailed });
    });
    // The examples change the height of the page, so find the place once they are drawn.
    building.then(() => {
      if (target === explain) window.scrollTo(0, 0);
      else target.scrollIntoView();
    }).catch((error) => console.error(error));
  };

  // Going back to the data keeps its settings, which are in the address before the #.
  for (const link of toData) {
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      if (window.location.hash) window.history.pushState(null, '', `${window.location.pathname}${window.location.search}`);
      show();
      window.scrollTo(0, 0);
    });
  }
  window.addEventListener('hashchange', show);
  window.addEventListener('popstate', show);
  show();
}

/* ---------- The address holds the view, so a copied link reopens it ---------- */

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
  const query = params.toString();
  const next = `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(null, '', next);
  }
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
  const shown = shownHere();
  const blob = await chartToPng({
    title: figure.title,
    subtitle: `${figure.subtitle.textContent}${model.readoutNote ? ` Showing the ${model.readoutNote}.` : ''}`,
    legend: model.table,
    model,
    footnotes: [`Sources: ${shown.map((series) => series.credit).join('; ')}.`, SITE],
  }, readTheme());
  saveFile(blob, fileName(figure, 'png'));
}

/* ---------- Start ---------- */

function renderColophon() {
  const sources = byId('sources');
  sources.append('Sources: ');
  // The readings the site averages come first, then the published records.
  const listed = data.series.filter((series) => !series.derived);
  [...listed.filter((series) => series.kind !== 'published'), ...listed.filter((series) => series.kind === 'published')].forEach((series, i) => {
    if (i > 0) sources.append('; ');
    sources.append(element('a', { href: series.url, textContent: series.source }));
  });
  sources.append('. Land outline: Natural Earth.');

  const updated = new Date(`${data.updated}T00:00:00Z`).toLocaleDateString('en-US', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const release = data.ghcn_version ? ` GHCN release ${data.ghcn_version.replace(/^ghcnm\./, '')}.` : '';
  const summary = data.summary.land.raw;
  const sea = data.summary.ocean.raw;
  const count = (n) => n.toLocaleString('en-US');
  const baseline = data.station_baseline.join(EN_DASH);
  byId('updated').textContent = `Data last updated ${updated}.${release} It refreshes monthly. `
    + `On land, the raw series uses ${count(summary.stations_used)} of the ${count(summary.stations_in_file)} stations in the file `
    + `(the rest have too few readings in ${baseline} to set a baseline) and leaves out the ${count(summary.values_failing_qc)} readings that failed NOAA’s quality checks. `
    + `At sea, it uses ${count(sea.boxes_used)} of the ${count(sea.boxes_in_file)} 2° boxes that have ever had a reading (the rest, again, have too few in ${baseline}).`;
}

async function start() {
  setUpTheme();
  setUpTabs();
  try {
    const response = await fetch('data/temperature.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    console.error(error);
    dataFailed = true;
    if (explainer) explainer.render();
    document.querySelector('#figure-series .plot-message').textContent =
      'The temperature data didn’t load. Reload the page to try again.';
    for (const id of ['figure-difference', 'figure-coverage', 'figure-map', 'controls', 'detail']) byId(id).hidden = true;
    for (const section of document.querySelectorAll('.numbers')) section.hidden = true;
    return;
  }

  readUrl();
  // A link that uses the less common settings opens with them on show.
  byId('more-options').open = state.period !== 'year' || state.smoothing > 0 || !state.annual || state.trend || state.band
    || state.baseline.join('-') !== '1961-1990' || state.to !== lastYearFor(state.period)
    || ![firstYear(), 1950, 1980].includes(state.from);
  setUpFigure('series', {
    label: 'Line chart of temperature anomaly for each series.',
    fileStem: 'simpletemp_anomaly',
  });
  setUpFigure('difference', {
    label: 'Line chart of the raw series minus each adjusted record.',
    fileStem: 'simpletemp_raw-minus-adjusted',
  });
  setUpCoverage();
  setUpControls();
  setUpMap();
  renderColophon();
  render();
  if (explainer) explainer.render();
}

start();
