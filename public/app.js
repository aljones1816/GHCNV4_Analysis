import { chartToPng, createChart, formatNumber, readTheme } from './chart.js';
import { correlation, describe, difference, isNumber, linearTrend, movingAverage, rebaseline } from './stats.js';

const RAW_ID = 'ghcn';
const EN_DASH = '\u2013';
const REPO = 'github.com/aljones1816/GHCNV4_Analysis';

const state = {
  from: null,
  to: null,
  baseline: [1961, 1990],
  smoothing: 0,
  annual: true,
  trend: false,
  hidden: new Set(),
};

let data = null;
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

/* ---------- Deriving what to draw ---------- */

/** The lines each figure is about, as full-length series on the chosen baseline. */
function figureLines(theme) {
  const based = {};
  for (const series of data.series) {
    based[series.id] = rebaseline(data.years, data.values[series.id], state.baseline);
  }
  const visible = data.series.filter((series) => !state.hidden.has(series.id));

  const seriesLines = visible.map((series) => ({
    id: series.id,
    name: series.name,
    color: theme.series[series.id],
    values: based[series.id],
  }));

  const rawVisible = !state.hidden.has(RAW_ID);
  const differenceLines = visible
    .filter((series) => series.id !== RAW_ID && rawVisible)
    .map((series) => ({
      id: series.id,
      name: `Raw minus ${series.name}`,
      shortName: series.name,
      color: theme.series[series.id],
      values: difference(based[RAW_ID], based[series.id]),
    }));

  return { seriesLines, differenceLines };
}

/** Cut the lines to the selected years and add the overlays that are switched on. */
function buildModel(lines, options = {}) {
  const start = data.years.indexOf(state.from);
  const end = data.years.indexOf(state.to) + 1;
  const years = data.years.slice(start, end);
  const overlayOn = state.smoothing > 0 || state.trend;
  const layers = [];
  const rows = [];
  const table = [];

  for (const line of lines) {
    const annual = line.values.slice(start, end);
    // Smooth over the full record, then cut, so the window can reach outside the selection.
    const smooth = state.smoothing > 0 ? movingAverage(line.values, state.smoothing).slice(start, end) : null;
    const fit = linearTrend(years, annual);
    const trend = state.trend && fit
      ? years.map((year) => (year >= fit.firstYear && year <= fit.lastYear ? fit.at(year) : null))
      : null;

    if (state.annual) layers.push({ id: line.id, color: line.color, kind: 'annual', values: annual, faded: overlayOn });
    if (smooth) layers.push({ id: line.id, color: line.color, kind: 'smooth', values: smooth });
    if (trend) layers.push({ id: line.id, color: line.color, kind: 'trend', values: trend });

    const readout = state.annual ? annual : smooth || trend;
    if (readout) rows.push({ id: line.id, name: line.name, color: line.color, values: readout });
    table.push({ ...line, values: annual, fit });
  }

  let readoutNote = '';
  if (!state.annual) readoutNote = state.smoothing > 0 ? `${state.smoothing}-year average` : 'linear trend';

  // Draw the first line (the raw series) last so it sits on top.
  layers.reverse();
  return { years, layers, rows, table, readoutNote, ...options };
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
    || (nothingToDraw ? 'Turn on annual values, a smoothing window or the linear trend to draw the lines.' : '');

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
  const items = data.series.map((series) => {
    const shown = !state.hidden.has(series.id);
    const button = element('button', { type: 'button', className: 'legend-item' }, [
      legendKey(theme.series[series.id]),
      series.name,
    ]);
    button.setAttribute('aria-pressed', String(shown));
    button.title = shown ? `Hide ${series.name}` : `Show ${series.name}`;
    button.addEventListener('click', () => {
      if (shown) state.hidden.add(series.id);
      else state.hidden.delete(series.id);
      render();
      figure.legend.querySelectorAll('button')[data.series.indexOf(series)].focus();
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

function dataTable(model) {
  const head = element('tr', {}, [
    element('th', { scope: 'col', textContent: 'Year' }),
    ...model.table.map((line) => element('th', { scope: 'col', textContent: `${line.name}, °C` })),
  ]);
  const body = model.years.map((year, i) => element('tr', {}, [
    element('th', { scope: 'row', textContent: String(year) }),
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

function seriesCaption(model) {
  const trends = model.table.filter((line) => line.fit);
  if (trends.length === 0) return '';
  const phrase = (line) => `${formatNumber(line.fit.perDecade, 2, { sign: true })} for ${line.name}`;
  const raw = trends.find((line) => line.id === RAW_ID);
  const others = trends.filter((line) => line.id !== RAW_ID);
  if (!raw) return `Linear trend over ${rangeLabel()}, in °C per decade: ${listWithAnd(others.map(phrase))}.`;
  const lead = `Over ${rangeLabel()} the raw series has a linear trend of ${formatNumber(raw.fit.perDecade, 2, { sign: true })} °C per decade`;
  return others.length ? `${lead}, against ${listWithAnd(others.map(phrase))}.` : `${lead}.`;
}

function differenceCaption(model) {
  return model.table.map((line) => {
    const summary = describe(model.years, line.values);
    if (!summary) return '';
    const size = formatNumber(Math.abs(summary.mean), 2);
    const average = Number(size) === 0
      ? 'matches it on average'
      : `averages ${size} °C ${summary.mean < 0 ? 'cooler' : 'warmer'}`;
    const gap = `${formatNumber(summary.widest.value, 2, { sign: true })} °C, in ${summary.widest.year}`;
    return `Against ${line.shortName} the raw series ${average} over ${rangeLabel()}; the widest gap is ${gap}.`;
  }).join(' ');
}

function renderNumbers(model) {
  byId('numbers-title').textContent = `Numbers for ${rangeLabel()}`;
  const holder = byId('numbers-table');
  if (model.table.length === 0) {
    holder.replaceChildren(element('p', { className: 'cell-note', textContent: 'Turn on a series in the legend to see its numbers.' }));
    return;
  }

  const columns = ['Series', 'Trend, °C per decade', 'R² of trend', 'Mean, °C', 'Std dev, °C', 'Coolest year', 'Warmest year', 'Correlation with raw'];
  const raw = model.table.find((line) => line.id === RAW_ID);
  const extreme = (point) => `${formatNumber(point.value, 2, { sign: true })} (${point.year})`;

  const rows = model.table.map((line) => {
    const summary = describe(model.years, line.values);
    const r = raw && line.id !== RAW_ID ? correlation(raw.values, line.values) : null;
    const name = element('span', { className: 'series-name' }, [legendKey(line.color), line.name]);
    const cells = summary
      ? [
        line.fit ? formatNumber(line.fit.perDecade, 3, { sign: true }) : EN_DASH,
        line.fit ? formatNumber(line.fit.rSquared, 3) : EN_DASH,
        formatNumber(summary.mean, 3, { sign: true }),
        formatNumber(summary.stdDev, 3),
        extreme(summary.min),
        extreme(summary.max),
        isNumber(r) ? formatNumber(r, 3) : EN_DASH,
      ]
      : Array(columns.length - 1).fill(EN_DASH);
    return element('tr', {}, [
      element('th', { scope: 'row' }, [name]),
      ...cells.map((textContent) => element('td', { textContent })),
    ]);
  });

  holder.replaceChildren(element('table', {}, [
    element('thead', {}, [element('tr', {}, columns.map((textContent) => element('th', { scope: 'col', textContent })))]),
    element('tbody', {}, rows),
  ]));
}

/* ---------- Rendering everything from the current settings ---------- */

function render() {
  if (!data) return;
  const theme = readTheme();
  const { seriesLines, differenceLines } = figureLines(theme);

  const seriesModel = buildModel(seriesLines);
  const differenceModel = buildModel(differenceLines, { symmetric: true, minHalfRange: 0.25 });

  const series = figures.series;
  series.subtitle.textContent = `°C relative to the ${baselineLabel()} average`;
  renderSeriesLegend(series, theme);
  renderFigure(series, seriesModel, theme, seriesLines.length ? '' : 'Turn on a series in the legend to draw it.');
  series.caption.textContent = seriesCaption(seriesModel);

  const diff = figures.difference;
  diff.subtitle.textContent = `°C, with all three on the ${baselineLabel()} baseline. Above zero, the raw series is the warmer one.`;
  renderDifferenceLegend(diff, differenceLines);
  let missing = '';
  if (state.hidden.has(RAW_ID)) missing = 'Turn GHCN raw back on in the legend above to compare it with the adjusted records.';
  else if (differenceLines.length === 0) missing = 'Turn on NASA GISTEMP or CRUTEM5 in the legend above to compare the raw series with it.';
  renderFigure(diff, differenceModel, theme, missing);
  diff.caption.textContent = missing ? '' : differenceCaption(differenceModel);

  renderNumbers(seriesModel);
  syncControls();
}

/* ---------- Controls ---------- */

function syncControls() {
  byId('from-year').value = state.from;
  byId('to-year').value = state.to;
  const lastYear = data.years[data.years.length - 1];
  for (const button of document.querySelectorAll('.presets button')) {
    const from = button.dataset.from === 'all' ? data.years[0] : Number(button.dataset.from);
    button.setAttribute('aria-pressed', String(state.from === from && state.to === lastYear));
  }
}

function setUpControls() {
  const firstYear = data.years[0];
  const lastYear = data.years[data.years.length - 1];
  const message = byId('controls-message');
  const fromInput = byId('from-year');
  const toInput = byId('to-year');
  for (const input of [fromInput, toInput]) {
    input.min = firstYear;
    input.max = lastYear;
  }

  const applyYears = () => {
    const from = Math.round(Number(fromInput.value));
    const to = Math.round(Number(toInput.value));
    const valid = fromInput.value !== '' && toInput.value !== ''
      && from >= firstYear && to <= lastYear && to - from >= 2;
    if (valid) {
      state.from = from;
      state.to = to;
      message.textContent = '';
    } else {
      message.textContent = `Pick a first and last year between ${firstYear} and ${lastYear}, at least two years apart.`;
    }
    render();
  };
  fromInput.addEventListener('change', applyYears);
  toInput.addEventListener('change', applyYears);
  byId('controls').addEventListener('submit', (event) => event.preventDefault());

  for (const button of document.querySelectorAll('.presets button')) {
    button.addEventListener('click', () => {
      state.from = button.dataset.from === 'all' ? firstYear : Number(button.dataset.from);
      state.to = lastYear;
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
  });
  media.addEventListener('change', () => {
    label();
    render();
  });
  label();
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
  return `${figure.fileStem}_${state.from}-${state.to}_baseline-${state.baseline.join('-')}.${extension}`;
}

function downloadCsv(figure) {
  const model = figure.model;
  const quote = (text) => `"${String(text).replace(/"/g, '""')}"`;
  const lines = [['Year', ...model.table.map((line) => quote(`${line.name} (deg C vs ${state.baseline.join('-')})`))].join(',')];
  model.years.forEach((year, i) => {
    lines.push([year, ...model.table.map((line) => (isNumber(line.values[i]) ? line.values[i].toFixed(3) : ''))].join(','));
  });
  saveFile(new Blob([lines.join('\n') + '\n'], { type: 'text/csv' }), fileName(figure, 'csv'));
}

async function downloadPng(figure) {
  const model = figure.model;
  const blob = await chartToPng({
    title: figure.title,
    subtitle: `${figure.subtitle.textContent}${model.readoutNote ? ` Showing the ${model.readoutNote}.` : ''}`,
    legend: model.table,
    model,
    footnotes: [`Sources: ${data.series.map((series) => series.source).join('; ')}.`, REPO],
  }, readTheme());
  saveFile(blob, fileName(figure, 'png'));
}

/* ---------- Start ---------- */

function renderColophon() {
  const sources = byId('sources');
  sources.append('Sources: ');
  data.series.forEach((series, i) => {
    if (i > 0) sources.append('; ');
    sources.append(element('a', { href: series.url, textContent: series.source }));
  });
  sources.append('.');

  const updated = new Date(`${data.updated}T00:00:00Z`).toLocaleDateString('en-US', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const release = data.ghcn_version ? ` GHCN release ${data.ghcn_version.replace(/^ghcnm\./, '')}.` : '';
  byId('updated').textContent = `Data last updated ${updated}.${release} It refreshes monthly.`;
}

async function start() {
  setUpTheme();
  try {
    const response = await fetch('data/temperature.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    data = await response.json();
  } catch (error) {
    console.error(error);
    document.querySelector('#figure-series .plot-message').textContent =
      'The temperature data didn’t load. Reload the page to try again.';
    byId('figure-difference').hidden = true;
    document.querySelector('.numbers').hidden = true;
    return;
  }

  state.from = data.years[0];
  state.to = data.years[data.years.length - 1];
  setUpFigure('series', {
    label: 'Line chart of global land temperature anomaly by year for each series.',
    fileStem: 'simpletemp_anomaly',
  });
  setUpFigure('difference', {
    label: 'Line chart of the raw series minus each adjusted record, by year.',
    fileStem: 'simpletemp_raw-minus-adjusted',
  });
  setUpControls();
  renderColophon();
  render();
}

start();
