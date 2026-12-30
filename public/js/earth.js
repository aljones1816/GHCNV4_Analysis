// The real-data parts of the story: two "On Earth" insets and the closing record.
// Everything here is read from the files the Earth pipeline writes (python main.py). Nothing is simulated.

import { format, onCopyChange, refresh, render, setData, text } from './content.js';
import { failed, load } from './data.js';
import { colours, drawEarth, plot, register } from './draw.js';
import { changeAlong, linearTrend, periodMeans, rebaselineMonthly } from '../stats.js';

const $ = (id) => document.getElementById(id);
const pressed = (button, yes) => button.setAttribute('aria-pressed', String(yes));
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const EARTH_PLATE = '#f8faf5';

function lineLegend(container, items) {
  container.replaceChildren(...items.map((item) => {
    const entry = document.createElement('span');
    const symbol = document.createElement('i');
    symbol.className = item.dashed ? 'line-symbol dashed' : 'line-symbol';
    if (item.dashed) symbol.style.borderTopColor = item.colour;
    else symbol.style.background = item.colour;
    const name = document.createElement('span');
    if (item.key) render(name, item.key);
    else name.textContent = item.name;
    entry.append(symbol, name);
    return entry;
  }));
}

function fillTable(element, caption, head, rows) {
  const cell = (tag, value, scope) => {
    const made = document.createElement(tag);
    made.textContent = value;
    if (scope) made.scope = scope;
    return made;
  };
  const title = document.createElement('caption');
  title.textContent = caption;
  const thead = document.createElement('thead');
  const header = document.createElement('tr');
  header.append(...head.map((value) => cell('th', value, 'col')));
  thead.append(header);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const line = document.createElement('tr');
    line.append(...row.map((value, index) => (index ? cell('td', value) : cell('th', value, 'row'))));
    tbody.append(line);
  }
  element.replaceChildren(title, thead, tbody);
}

// ---------------------------------------------------------------- two stations, two climates

function pairInset(evidence) {
  const C = colours();
  const { comparison } = evidence;
  const [warm, cold] = comparison.stations;
  const state = { mode: 'absolute' };
  const palette = [C.accent, C.truth];

  const draw = register(() => {
    const absolute = state.mode === 'absolute';
    plot($('pair-chart'), comparison.stations.map((station, index) => ({
      values: absolute ? station.absolute_c : station.anomaly_c, colour: palette[index], width: 2,
    })), {
      first: comparison.first_year, background: colours().earthPaper,
      unit: text(absolute ? 'earth.anomaly.unitAbsolute' : 'earth.anomaly.unitAnomaly'),
    });
    $('pair-chart').setAttribute('aria-label', text('earth.anomaly.alt', {
      a: warm.place, b: cold.place, first: comparison.first_year, last: comparison.last_year,
      view: text(absolute ? 'earth.anomaly.absolute' : 'earth.anomaly.anomaly').toLowerCase(),
    }));
    pressed($('pair-absolute'), absolute);
    pressed($('pair-anomaly'), !absolute);
  });
  $('pair-absolute').addEventListener('click', () => { state.mode = 'absolute'; draw(); });
  $('pair-anomaly').addEventListener('click', () => { state.mode = 'anomaly'; draw(); });
  draw();

  lineLegend($('pair-legend'), comparison.stations.map((station, index) => ({
    name: station.place, colour: palette[index],
  })));
  const table = () => fillTable($('pair-table'), text('earth.anomaly.title'),
    ['', ...comparison.stations.flatMap((station) => [
      `${station.place}, ${text('earth.anomaly.unitAbsolute')}`, `${station.place}, ${text('earth.anomaly.unitAnomaly')}`])],
    warm.absolute_c.map((_, i) => [comparison.first_year + i,
      ...comparison.stations.flatMap((station) => [format(station.absolute_c[i], 'n2'), format(station.anomaly_c[i], 's2')])]));
  table();
  onCopyChange(table);
}

// ---------------------------------------------------------------- where the thermometers are

function networkInset(evidence, outline) {
  const { network } = evidence;
  const slider = $('network-year');
  slider.min = network.first_year;
  slider.max = network.last_year;
  const perRow = 360 / network.degrees;
  // Each square's spans of reporting years, unpacked once: [first, last, first, last, ...] as years since first_year.
  const spans = network.spans.map((packed) => {
    const years = [];
    for (let at = 0; at < packed.length; at += 2) years.push(parseInt(packed.slice(at, at + 2), 16));
    return years;
  });
  const colour = 'rgba(38,75,71,.82)';

  const draw = register(() => {
    const year = Number(slider.value);
    const offset = year - network.first_year;
    const squares = [];
    for (let i = 0; i < spans.length; i++) {
      const years = spans[i];
      for (let k = 0; k < years.length; k += 2) {
        if (offset >= years[k] && offset <= years[k + 1]) {
          const index = network.squares[i];
          squares.push({
            lon: (index % perRow) * network.degrees - 180, lat: Math.floor(index / perRow) * network.degrees - 90,
            size: network.degrees, colour,
          });
          break;
        }
      }
    }
    drawEarth($('network-map'), outline.path, squares, {
      background: '#e3ecea', land: '#ecebd6', minPixels: 1.6,
    });
    const counts = { year, count: network.stations[offset], squares: network.squares_occupied[offset] };
    $('network-year-out').textContent = year;
    render($('network-count'), 'earth.network.count', counts);
    $('network-map').setAttribute('aria-label', text('earth.network.alt', counts));
  });
  slider.addEventListener('input', draw);
  draw();
}

// ---------------------------------------------------------------- the closing record

/** One value per complete year from a monthly series that starts in January of the first year. */
function annual(monthly, years) {
  return periodMeans(monthly, years, ALL_MONTHS);
}

/** Numbers the copy quotes, worked out from the published series with the site's tested arithmetic. */
function summary(earth) {
  const count = earth.last_complete_year - earth.first_year + 1;
  const years = Array.from({ length: count }, (_, i) => earth.first_year + i);
  const change = (region, series) => changeAlong(linearTrend(years, annual(earth.monthly[region][series], count)));
  return {
    firstYear: earth.first_year,
    lastYear: earth.last_complete_year,
    updated: earth.updated,
    ghcnVersion: earth.ghcn_version,
    hadsstVersion: earth.hadsst_version,
    stationsUsed: earth.summary.land.raw.stations_used,
    coverageFirst: earth.coverage.combined.percent[0],
    coverageLast: earth.coverage.combined.percent[count - 1],
    change: {
      raw: change('combined', 'raw'), adjusted: change('combined', 'adjusted'),
      landRaw: change('global', 'raw'), landAdjusted: change('global', 'adjusted'),
      oceanRaw: change('ocean', 'raw'), oceanAdjusted: change('ocean', 'adjusted'),
    },
  };
}

function earthRecord(earth) {
  const C = colours();
  const count = earth.last_complete_year - earth.first_year + 1;
  const monthly = earth.monthly.combined;
  const baseline = earth.station_baseline;
  // NASA publishes GISTEMP against 1951-1980; move it to the baseline of the other three, month by month.
  const lines = [
    { id: 'giss', colour: C.truth, width: 1.6, values: annual(rebaselineMonthly(monthly.giss, earth.first_year, baseline), count) },
    { id: 'crutem', colour: C.naive, width: 1.8, dashed: true, values: annual(monthly.crutem, count) },
    { id: 'raw', colour: '#946043', width: 1.8, dashed: true, values: annual(monthly.raw, count) },
    { id: 'adjusted', colour: C.recon, width: 2.6, values: annual(monthly.adjusted, count) },
  ].map((line) => ({ ...line, on: true }));
  const order = ['adjusted', 'raw', 'giss', 'crutem'].map((id) => lines.find((line) => line.id === id));

  const buttons = order.map((line) => {
    const button = document.createElement('button');
    button.type = 'button';
    render(button, `figures.earth-record.${line.id}`);
    button.addEventListener('click', () => { line.on = !line.on; draw(); });
    return button;
  });
  $('earth-series').replaceChildren(...buttons);

  const every = lines.flatMap((line) => line.values).filter((value) => value !== null);
  const range = { min: Math.floor(Math.min(...every) * 2) / 2, max: Math.ceil(Math.max(...every) * 2) / 2 };

  const draw = register(() => {
    plot($('earth-chart'), lines.map((line) => ({ ...line, hidden: !line.on })), {
      first: earth.first_year, ...range, unit: text('figures.earth-record.unit'), background: EARTH_PLATE,
    });
    $('earth-chart').setAttribute('aria-label', text('figures.earth-record.alt'));
    lineLegend($('earth-legend'), order.filter((line) => line.on)
      .map((line) => ({ key: `figures.earth-record.${line.id}`, colour: line.colour, dashed: line.dashed })));
    order.forEach((line, index) => pressed(buttons[index], line.on));
  });
  draw();

  const table = () => fillTable($('earth-table'), text('figures.earth-record.table'),
    ['', ...order.map((line) => text(`figures.earth-record.${line.id}`))],
    Array.from({ length: count }, (_, i) => [earth.first_year + i, ...order.map((line) => format(line.values[i], 's2'))]));
  table();
  onCopyChange(table);
}

/** Load the real-data files in the background and draw each part as its data arrives. */
export function initEarth() {
  const story = load('earthStory').then((evidence) => {
    setData('es', evidence);
    refresh();
    pairInset(evidence);
    return evidence;
  }).catch((error) => {
    console.error(error);
    failed($('earth-anomaly'), text('status.failed'));
    failed($('earth-network'), text('status.failed'));
    return null;
  });

  Promise.all([story, load('earthLand')]).then(([evidence, outline]) => {
    if (evidence) networkInset(evidence, outline);
  }).catch((error) => {
    console.error(error);
    failed($('earth-network'), text('status.failed'));
  });

  load('earth').then((earth) => {
    setData('earth', summary(earth));
    refresh();
    earthRecord(earth);
  }).catch((error) => {
    console.error(error);
    failed(document.querySelector('[data-target="figure.earth-record"]'), text('status.failed'));
  });
}
