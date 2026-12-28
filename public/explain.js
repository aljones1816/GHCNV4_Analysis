// The "How it works" tab: one small example for each idea the charts rest on.
// The words are in index.html; this file draws the examples and wires up
// their controls. The arithmetic is in explain-data.js and stats.js.

import { createChart, formatNumber, readTheme, svgElement } from './chart.js';
import {
  BASELINE, STATIONS, anomaliesFrom, averageAcross, boxAverages, boxShape, jumpAt, knownRegion, monthlyReadings,
  movedStation, noise, regionEstimates, removeJump, yearlyRecords,
} from './explain-data.js';
import { binColor } from './map.js';
import { difference, linearTrend, periodMeans, rebaselineMonthly } from './stats.js';

const EN_DASH = '\u2013';
const PLUS_MINUS = '\u00b1';
const DEGREES = '\u00a0°C';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

// Two charts stacked in one example are each shorter than a chart on its own.
const STACKED = { ratio: 0.34, least: 170, most: 230 };
const SINGLE = { ratio: 0.46, least: 230, most: 320 };

const signed = (value, decimals = 2) => `${formatNumber(value, decimals, { sign: true })}${DEGREES}`;
const plain = (value, decimals = 1) => `${formatNumber(value, decimals)}${DEGREES}`;
const yearsFrom = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
const extent = (lists) => [Math.min(...lists.flat()), Math.max(...lists.flat())];
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function legendKey(color) {
  const key = element('span', { className: 'legend-key' });
  key.style.setProperty('--key', color);
  return key;
}

/** A row of buttons of which one is chosen. Returns a function that marks the chosen one. */
function choiceButtons(holder, options, isChosen, choose) {
  const buttons = options.map((option) => {
    const button = element('button', { type: 'button', className: 'quiet-button', textContent: option.name });
    button.addEventListener('click', () => choose(option));
    return button;
  });
  holder.replaceChildren(...buttons);
  return () => buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(isChosen(options[i]))));
}

/** The numbers an example comes down to: { label, value, color, note }. */
function showStats(holder, items) {
  holder.replaceChildren(...items.map((item) => element('div', {}, [
    element('dt', {}, [...(item.color ? [legendKey(item.color)] : []), item.label]),
    element('dd', {}, [item.value, ...(item.note ? [element('span', { className: 'stat-note', textContent: item.note })] : [])]),
  ])));
}

function setUp(root, id) {
  const figure = root.querySelector(`#${id}`);
  const part = (role) => figure.querySelector(`[data-role="${role}"]`);
  return { figure, part, stats: part('stats'), result: part('result') };
}

/** A chart of the site's real data, which may still be loading or may have failed to. */
function dataPlot(holder, source, options) {
  const message = holder.querySelector('.plot-message');
  const mount = element('div', { hidden: true });
  holder.append(mount);
  const chart = createChart(mount, options);
  return {
    chart,
    /** The data if it has arrived; otherwise says why there is no chart yet. */
    ready() {
      const data = source.data();
      mount.hidden = !data;
      message.hidden = Boolean(data);
      if (!data) {
        message.textContent = source.failed()
          ? 'The temperature data didn’t load. Reload the page to try again.'
          : 'Loading temperature data…';
      }
      return data;
    },
  };
}

/** The line the site opens on: the whole globe from raw readings, one value per year, on a chosen baseline. */
function globalRawYearly(data, baseline) {
  const count = data.last_complete_year - data.first_year + 1;
  return periodMeans(rebaselineMonthly(data.monthly.combined.raw, data.first_year, baseline), count, ALL_MONTHS);
}

/** Whichever of the theme's ink and surface reads better on a fill given as #rrggbb. */
function textOn(fill, theme) {
  const luminance = (hex) => {
    const match = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!match) return null;
    const [r, g, b] = [0, 2, 4]
      .map((at) => parseInt(match[1].slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [on, ink, surface] = [fill, theme.ink, theme.surface].map(luminance);
  if (on === null || ink === null || surface === null) return theme.ink;
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return contrast(on, ink) >= contrast(on, surface) ? theme.ink : theme.surface;
}

/**
 * Shading between a line and the level it is measured from: warm where the
 * line is above it, cool where it is below. A point is added wherever the two
 * cross, so that each colour stops exactly at the crossing.
 */
function gapBands(xs, values, level, theme) {
  const at = [];
  const line = [];
  const floor = [];
  xs.forEach((x, i) => {
    at.push(x);
    line.push(values[i]);
    floor.push(level[i]);
    if (i === xs.length - 1) return;
    const here = values[i] - level[i];
    const next = values[i + 1] - level[i + 1];
    if (here * next >= 0) return;
    const part = here / (here - next);
    const crossing = level[i] + part * (level[i + 1] - level[i]);
    at.push(x + part * (xs[i + 1] - x));
    line.push(crossing);
    floor.push(crossing);
  });
  return [
    { xs: at, color: theme.map.warm[2], low: floor, high: line.map((value, i) => Math.max(value, floor[i])), opacity: 0.45 },
    { xs: at, color: theme.map.cool[2], low: line.map((value, i) => Math.min(value, floor[i])), high: floor, opacity: 0.45 },
  ];
}

/* ---------- An anomaly is a reading compared with what is usual ---------- */

function anomalyExample(root) {
  const { part, result } = setUp(root, 'demo-anomaly');
  const FIRST = 2016;
  const YEARS = 5;
  const records = STATIONS.map((station) => monthlyReadings(station, YEARS));
  const xs = Array.from({ length: YEARS * 12 }, (_, i) => FIRST + Math.floor(i / 12) + ((i % 12) + 0.5) / 12);
  const labels = xs.map((_, i) => `${MONTHS[i % 12]} ${FIRST + Math.floor(i / 12)}`);
  const zero = xs.map(() => 0);
  // Each station gets thirty degrees of axis around its own climate: the same
  // scale for all three, close enough in that the gap between the lines shows.
  const readingRange = (station) => {
    const centre = Math.round(station.average / 5) * 5;
    return [centre - 15, centre + 15];
  };
  const anomalyRange = extent(records.map((record) => record.anomalies));
  // Pointing at a month in one chart picks out the same month in the other.
  const charts = {};
  charts.readings = createChart(part('plot-readings'), {
    label: '', shape: STACKED, onReadout: (index) => charts.anomalies.readout(index),
  });
  charts.anomalies = createChart(part('plot-anomalies'), {
    label: '', shape: STACKED, onReadout: (index) => charts.readings.readout(index),
  });
  let chosen = 0;

  // The sum in the words beside the example, done on the first station's most unusual month.
  const worked = root.querySelector('#anomaly-worked');
  if (worked) {
    const record = records[0];
    const at = record.anomalies.indexOf(Math.max(...record.anomalies));
    const month = FULL_MONTHS[at % 12];
    worked.textContent = `In ${month} ${FIRST + Math.floor(at / 12)} the ${STATIONS[0].name.toLowerCase()} read ${plain(record.readings[at])}. `
      + `Its ${month}s usually average ${plain(record.usual[at])}, so the anomaly was ${signed(record.anomalies[at], 1)}.`;
  }

  const draw = (theme) => {
    const station = STATIONS[chosen];
    const record = records[chosen];
    const shared = { xs, labels, domain: [FIRST, FIRST + YEARS], pointNoun: 'month' };
    const anomalyRow = { name: 'Anomaly', color: theme.series.raw, values: record.anomalies, format: (value) => signed(value, 1) };
    mark();
    charts.readings.update({
      ...shared,
      label: `Line chart of five years of monthly readings at the ${station.name.toLowerCase()}, beside what is usual for each month.`,
      range: readingRange(station),
      format: plain,
      bands: gapBands(xs, record.readings, record.usual, theme),
      layers: [
        { id: 'usual', color: theme.series.adjusted, kind: 'annual', values: record.usual, dashed: true },
        { id: 'reading', color: theme.series.raw, kind: 'annual', values: record.readings },
      ],
      rows: [
        { name: 'Reading', color: theme.series.raw, values: record.readings },
        { name: 'Usual', color: theme.series.adjusted, values: record.usual },
        { ...anomalyRow, color: 'transparent', mark: false },
      ],
    }, theme);
    charts.anomalies.update({
      ...shared,
      label: `Line chart of the same readings at the ${station.name.toLowerCase()} as anomalies.`,
      range: anomalyRange,
      bands: gapBands(xs, record.anomalies, zero, theme),
      layers: [{ id: 'anomaly', color: theme.series.raw, kind: 'annual', values: record.anomalies }],
      rows: [anomalyRow],
    }, theme);

    const [coldest, hottest] = extent([record.readings]);
    const [lowest, highest] = extent([record.anomalies]);
    result.textContent = `${station.name}: over these five years the readings run from ${plain(coldest)} to ${plain(hottest)}. `
      + `The anomalies stay between ${signed(lowest, 1)} and ${signed(highest, 1)}.`;
  };

  const mark = choiceButtons(part('station'), STATIONS, (station) => station === STATIONS[chosen], (station) => {
    chosen = STATIONS.indexOf(station);
    draw(readTheme());
  });
  return draw;
}

/* ---------- A few stations can't give the temperature, but they can give the change ---------- */

function sampleExample(root) {
  const { part, result } = setUp(root, 'demo-sample');
  const region = knownRegion();
  const { columns, rows, squares } = region;
  const all = squares.map((_, index) => index);
  const hottestFirst = [...all].sort((a, b) => squares[b].usual - squares[a].usual);
  const patterns = [
    { name: 'Hot squares', squares: hottestFirst.slice(0, 8) },
    { name: 'Cold squares', squares: hottestFirst.slice(-8) },
    { name: 'One corner', squares: all.filter((index) => squares[index].row >= rows - 3 && squares[index].column >= columns - 3) },
    { name: 'Spread out', squares: all.filter((index) => [1, 5, 19, 23, 25, 29, 43, 47].includes(index)) },
    { name: 'None', squares: [] },
  ];
  // Temperatures are coloured by how far they sit from the region's usual 15 °C,
  // anomalies on the steps the map on the data tab uses.
  const views = [
    { id: 'reading', name: 'Temperature this year', edges: [1, 3, 6, 9, 12], centre: 15, ends: ['Colder', '°C', 'Hotter'] },
    { id: 'anomaly', name: 'Anomaly (difference from usual)', edges: [0.25, 0.75, 1.5, 2.5, 4], centre: 0, ends: ['Cooler than usual', '°C', 'Warmer than usual'] },
  ];
  // The bars that show how far off each average is share one scale, this many degrees either way.
  const FARTHEST = 10;
  const chosen = new Set(patterns[0].squares);
  let view = views[0];

  const grid = part('grid');
  grid.style.setProperty('--columns', columns);
  const cells = squares.map((square, index) => {
    const value = element('span', { className: 'square-value' });
    const button = element('button', { type: 'button', className: 'square', tabIndex: index === 0 ? 0 : -1 }, [value]);
    const facts = `${plain(square.reading)} this year, ${plain(square.usual)} usually, ${signed(square.anomaly, 1)} from usual`;
    button.title = facts.replace(/\u00a0/g, ' ');
    button.setAttribute('aria-label', `Row ${square.row + 1}, column ${square.column + 1}: ${facts}. Station`);
    button.addEventListener('click', () => {
      if (chosen.has(index)) chosen.delete(index);
      else chosen.add(index);
      draw(readTheme());
    });
    return { square, button, value };
  });
  grid.replaceChildren(...cells.map(({ button }) => button));

  // One stop for the Tab key; the arrow keys move from square to square.
  grid.addEventListener('keydown', (event) => {
    const moves = { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 };
    const from = cells.findIndex(({ button }) => button === document.activeElement);
    if (from === -1 || !moves[event.key]) return;
    event.preventDefault();
    const to = from + moves[event.key];
    const sameRow = Math.floor(to / columns) === Math.floor(from / columns);
    if (to < 0 || to >= cells.length || (Math.abs(moves[event.key]) === 1 && !sameRow)) return;
    cells[from].button.tabIndex = -1;
    cells[to].button.tabIndex = 0;
    cells[to].button.focus();
  });

  const scale = (theme) => {
    const steps = [
      ...theme.map.cool.map((color, i) => ({ color, edge: -view.edges[i] })).reverse(),
      { color: theme.map.middle, edge: view.edges[0] },
      ...theme.map.warm.map((color, i) => ({ color, edge: view.edges[i + 1] })),
    ];
    const edgeText = (edge) => formatNumber(edge + view.centre, 2, { sign: view.centre === 0 }).replace(/\.?0+$/, '');
    return [
      element('div', { className: 'scale-end' }, view.ends.map((textContent) => element('span', { textContent }))),
      element('div', { className: 'scale' }, steps.map((step, i) => {
        const swatch = element('div', { className: 'scale-swatch' });
        swatch.style.setProperty('--swatch', step.color);
        const edge = element('span', { className: 'scale-edge', textContent: i === steps.length - 1 ? '' : edgeText(step.edge) });
        return element('div', { className: 'scale-step' }, [swatch, edge]);
      })),
    ];
  };

  /** One way of averaging: what the stations say, the truth, and a bar for the distance between them. */
  const miss = (name, said, truth, error, offBy) => {
    const share = (Math.min(FARTHEST, Math.abs(error)) / FARTHEST) * 50;
    const bar = element('span', { className: 'miss-bar' });
    bar.style.setProperty('--from', `${error < 0 ? 50 - share : 50}%`);
    bar.style.setProperty('--size', `${share}%`);
    bar.hidden = share === 0;
    return [
      element('div', { className: 'miss-text' }, [
        element('p', { className: 'miss-name', textContent: name }),
        element('p', { className: 'miss-value' }, [element('strong', { textContent: said }), ` against a true ${truth}`]),
      ]),
      element('div', { className: 'miss-track' }, [bar]),
      element('p', { className: 'miss-off', textContent: offBy }),
    ];
  };

  const draw = (theme) => {
    markPattern();
    markView();
    for (const [index, { square, button, value }] of cells.entries()) {
      const has = chosen.has(index);
      const fill = binColor(square[view.id] - view.centre, view.edges, theme.map);
      button.style.setProperty('--fill', fill);
      button.style.setProperty('--on-fill', textOn(fill, theme));
      button.classList.toggle('has-station', has);
      button.setAttribute('aria-pressed', String(has));
      value.textContent = formatNumber(square[view.id], 1, { sign: view.id === 'anomaly' });
    }
    part('legend').replaceChildren(...scale(theme));

    const { truth, reading, anomaly } = regionEstimates(region, [...chosen]);
    const count = chosen.size;
    const one = count === 1;
    // How far off, worked out from the numbers as shown, so the three always add up for the reader.
    const shown = (value, decimals) => Number(value.toFixed(decimals));
    const readingError = count ? shown(reading, 1) - shown(truth.reading, 1) : 0;
    const anomalyError = count ? shown(anomaly, 2) - shown(truth.anomaly, 2) : 0;
    const exact = (error, decimals) => Number(formatNumber(Math.abs(error), decimals)) === 0;
    const off = (error, decimals) => {
      if (!count) return '';
      return exact(error, decimals) ? 'Spot on' : `${plain(Math.abs(error), decimals)} too ${error > 0 ? 'high' : 'low'}`;
    };
    part('misses').replaceChildren(
      element('p', { className: 'miss-title', textContent: `How far off ${one ? 'is your station' : `are your ${count ? `${count} ` : ''}stations`}?` }),
      element('div', { className: 'miss-ends' }, ['Too low', 'The truth', 'Too high'].map((textContent) => element('span', { textContent }))),
      ...miss(
        one ? 'Its temperature' : 'Straight average of their temperatures',
        count ? plain(reading) : EN_DASH, plain(truth.reading), readingError, off(readingError, 1),
      ),
      ...miss(
        one ? 'Its anomaly' : 'Average of their anomalies',
        count ? signed(anomaly) : EN_DASH, signed(truth.anomaly), anomalyError, off(anomalyError, 2),
      ),
    );

    if (!count) {
      result.textContent = 'Click a square to put a station on it.';
      return;
    }
    const sentences = [];
    if (Math.abs(readingError) < 0.5) {
      sentences.push(one
        ? 'This station happens to sit in a square much like the region as a whole, so even its own temperature lands close.'
        : 'These stations happen to sit in squares that average out like the whole region, so even the straight average lands close.');
    } else {
      const side = readingError > 0 ? 'hotter' : 'colder';
      sentences.push(one
        ? `This station sits in a square that is ${side} than the region as a whole, so its temperature says more about where it is than about this year.`
        : `These stations sit in squares that are ${side} than the region as a whole, so their straight average says more about where they are than about this year.`);
    }
    if (exact(anomalyError, 2)) {
      sentences.push(one ? 'Its anomaly lands on the truth.' : 'Their anomalies land on the truth.');
    } else if (Math.abs(anomalyError) < 0.1) {
      sentences.push(`${one ? 'Its anomaly lands' : 'Their anomalies land'} within ${plain(Math.abs(anomalyError), 2)} of the truth.`);
    } else {
      const closer = Math.abs(readingError) > 4 * Math.abs(anomalyError) ? 'far closer' : 'close';
      sentences.push(`${one ? 'Its anomaly is' : 'Their anomalies are'} ${closer}. What is left is the ${anomalyError > 0 ? 'south' : 'north'} `
        + 'going unmeasured: the north warmed a little more than the south this year.');
    }
    result.textContent = sentences.join(' ');
  };

  const sameSquares = (list) => list.length === chosen.size && list.every((index) => chosen.has(index));
  const markPattern = choiceButtons(part('pattern'), patterns, (pattern) => sameSquares(pattern.squares), (pattern) => {
    chosen.clear();
    for (const index of pattern.squares) chosen.add(index);
    draw(readTheme());
  });
  const markView = choiceButtons(part('show'), views, (option) => option === view, (option) => {
    view = option;
    draw(readTheme());
  });
  return draw;
}

/* ---------- Anomalies keep the average honest when stations come and go ---------- */

function stationsExample(root) {
  const { figure, part, stats, result } = setUp(root, 'demo-stations');
  const FIRST = 1950;
  const LAST = 2020;
  const DECADE = 10;
  const years = yearsFrom(FIRST, LAST);
  const labels = years.map(String);
  const records = yearlyRecords(FIRST, LAST, 0.2);
  const [coldest, hottest] = extent(records);
  const [lowest, highest] = extent(records.map((values) => anomaliesFrom(years, values, BASELINE)));
  const readings = createChart(part('plot-readings'), { label: '', shape: STACKED });
  const anomalies = createChart(part('plot-anomalies'), { label: '', shape: STACKED });
  const slider = figure.querySelector('#stations-year');
  const options = [{ name: 'None', index: null }, ...STATIONS.map((station, index) => ({ name: station.short, index }))];
  let closes = 0;

  const draw = (theme) => {
    const closeYear = Number(slider.value);
    const closed = closes === null ? null : STATIONS[closes];
    mark();
    slider.disabled = !closed;
    figure.querySelector('#stations-year-value').textContent = closed ? closeYear : '';

    const reported = records.map((values, i) => (i === closes ? values.map((value, j) => (years[j] < closeYear ? value : null)) : values));
    const asAnomalies = reported.map((values) => anomaliesFrom(years, values, BASELINE));
    const shared = {
      xs: years,
      labels,
      domain: [FIRST, LAST],
      // The line sits between the station's last year and the first year without it.
      events: closed ? [{ at: closeYear - 0.5, label: `${closed.short} closes` }] : [],
    };
    const model = (lists, range, format, label, notes) => {
      const average = averageAcross(lists);
      return {
        ...shared,
        label,
        range,
        format,
        notes,
        layers: [
          ...lists.map((values, i) => ({ id: STATIONS[i].id, color: theme.secondary, kind: 'annual', values, faded: true })),
          { id: 'average', color: theme.series.raw, kind: 'annual', values: average },
        ],
        rows: [
          { name: 'Average', color: theme.series.raw, values: average },
          ...lists.map((values, i) => ({ name: STATIONS[i].short, color: theme.secondary, values })),
        ],
      };
    };
    const readingModel = model(
      // Room above the hottest station for the name of the dashed line.
      reported, [coldest - 1, hottest + 6], plain,
      'Line chart of yearly readings at three stations and the average of the ones reporting.',
      STATIONS.map((station, i) => ({ x: FIRST, y: records[i][0], text: station.short })),
    );
    const anomalyModel = model(
      asAnomalies, [lowest - 0.2, highest + 0.2], undefined,
      'Line chart of the same three stations as anomalies, and the average of the ones reporting.',
    );
    readings.update(readingModel, theme);
    anomalies.update(anomalyModel, theme);

    // Warming a reader can check against the picture: the last ten years against the first ten.
    const apparent = (values) => mean(values.slice(-DECADE)) - mean(values.slice(0, DECADE));
    showStats(stats, [
      { label: 'Averaging the readings', value: signed(apparent(readingModel.rows[0].values)) },
      { label: 'Averaging the anomalies', value: signed(apparent(anomalyModel.rows[0].values)), note: 'what this site does' },
    ]);

    if (!closed) {
      result.textContent = 'With every station reporting throughout, the two ways of averaging agree, and both show the warming the stations really had.';
      return;
    }
    // What the average of the readings does the moment the station goes, with the weather taken out.
    const before = closeYear - 1 - FIRST;
    const others = records.filter((_, i) => i !== closes);
    const jump = averageAcross(others)[before] - averageAcross(records)[before];
    result.textContent = `When the ${closed.name.toLowerCase()} closes in ${closeYear}, the average of the readings ${jump > 0 ? 'jumps' : 'drops'} `
      + `${plain(Math.abs(jump))}, although no thermometer read any differently. That is the gap between the two numbers above. `
      + 'The average of the anomalies carries on as before.';
  };

  const mark = choiceButtons(part('closes'), options, (option) => option.index === closes, (option) => {
    closes = option.index;
    draw(readTheme());
  });
  slider.addEventListener('input', () => draw(readTheme()));
  return draw;
}

/* ---------- The baseline decides where zero is ---------- */

function baselineExample(root, source) {
  const { figure, part, stats, result } = setUp(root, 'demo-baseline');
  const LENGTH = 30;
  const plot = dataPlot(part('plot'), source, { label: '', shape: SINGLE });
  const slider = figure.querySelector('#baseline-start');
  const offered = [...part('offered').querySelectorAll('button')];
  let range = null;

  const draw = (theme) => {
    const data = plot.ready();
    slider.disabled = !data;
    for (const button of offered) button.disabled = !data;
    if (!data) return;

    const first = data.first_year;
    const last = data.last_complete_year;
    slider.min = first;
    slider.max = last - LENGTH + 1;
    const start = Number(slider.value);
    const baseline = [start, start + LENGTH - 1];
    const name = baseline.join(EN_DASH);
    figure.querySelector('#baseline-start-value').textContent = name;
    for (const button of offered) button.setAttribute('aria-pressed', String(Number(button.dataset.start) === start));

    // Hold the axis still across every baseline, so the line is seen to slide.
    if (!range) range = extent([globalRawYearly(data, [first, first + LENGTH - 1]), globalRawYearly(data, [last - LENGTH + 1, last])]);
    const years = yearsFrom(first, last);
    const values = globalRawYearly(data, baseline);
    plot.chart.update({
      label: `Line chart of global temperature from raw readings, measured from the ${name} average.`,
      xs: years,
      labels: years.map(String),
      domain: [first, last],
      range,
      spans: [{ from: baseline[0], to: baseline[1], label: 'Baseline' }],
      layers: [{ id: 'raw', color: theme.series.raw, kind: 'annual', values }],
      rows: [{ name: 'Raw readings', color: theme.series.raw, values }],
    }, theme);

    const fit = linearTrend(years, values);
    showStats(stats, [
      { label: `${last}, against ${name}`, value: signed(values[values.length - 1]), note: 'changes with the baseline' },
      { label: `Change per decade, ${first}${EN_DASH}${last}`, value: signed(fit.perDecade), note: 'the same on every baseline' },
    ]);
    result.textContent = 'The shaded years average zero by definition, and every other year is measured from there.';
  };

  slider.addEventListener('input', () => draw(readTheme()));
  for (const button of offered) {
    button.addEventListener('click', () => {
      slider.value = button.dataset.start;
      draw(readTheme());
    });
  }
  return draw;
}

/* ---------- Grid boxes stop crowded places counting extra ---------- */

function boxesExample(root) {
  const { part, stats, result } = setUp(root, 'demo-boxes');
  const MOST = 24;
  const boxes = [
    { name: 'Box A', change: 2.0, stations: 12, fill: '--map-warm-4' },
    { name: 'Box B', change: 1.0, stations: 3, fill: '--map-warm-3' },
    { name: 'Box C', change: 0.6, stations: 1, fill: '--map-warm-2' },
    { name: 'Box D', change: 0.4, stations: 1, fill: '--map-warm-1' },
  ];

  // Where a box's stations sit: the squares of a 5 x 5 grid in a shuffled order, each nudged off-centre.
  const places = (seed) => {
    const random = noise(seed);
    return Array.from({ length: 25 }, (_, i) => ({ order: random(), column: i % 5, row: Math.floor(i / 5) }))
      .sort((a, b) => a.order - b.order)
      .map(({ column, row }) => ({ left: 10 + column * 20 + 2 * random(), top: 10 + row * 20 + 2 * random() }));
  };

  const cells = boxes.map((box, index) => {
    const square = element('div', { className: 'box-square' });
    const dots = places(index + 1).slice(0, MOST).map(({ left, top }) => {
      const dot = element('span', { className: 'box-dot' });
      dot.style.left = `${left}%`;
      dot.style.top = `${top}%`;
      return dot;
    });
    square.append(...dots);
    const count = element('output');
    const step = (by, label) => {
      const button = element('button', { type: 'button', className: 'quiet-button', textContent: by > 0 ? '+' : '\u2212' });
      button.setAttribute('aria-label', label);
      button.addEventListener('click', () => {
        box.stations = Math.max(0, Math.min(MOST, box.stations + by));
        draw();
      });
      return button;
    };
    const fewer = step(-1, `Take a station out of ${box.name}`);
    const more = step(1, `Add a station to ${box.name}`);
    const cell = element('div', { className: 'box' }, [
      square,
      element('p', { className: 'box-name', textContent: box.name }),
      element('p', { className: 'box-fact', textContent: `Warmed ${plain(box.change)}` }),
      element('p', { className: 'stepper-label', textContent: 'Stations' }),
      element('div', { className: 'stepper' }, [fewer, count, more]),
    ]);
    return { box, cell, square, dots, count, fewer, more };
  });
  part('boxes').replaceChildren(...cells.map(({ cell }) => cell));

  const draw = () => {
    for (const { box, square, dots, count, fewer, more } of cells) {
      square.classList.toggle('empty', box.stations === 0);
      square.style.setProperty('--fill', `var(${box.fill})`);
      dots.forEach((dot, i) => {
        dot.hidden = i >= box.stations;
      });
      count.textContent = box.stations;
      fewer.disabled = box.stations === 0;
      more.disabled = box.stations === MOST;
    }
    const { everyStation, everyBox } = boxAverages(boxes);
    showStats(stats, [
      { label: 'Counting every station equally', value: everyStation === null ? EN_DASH : signed(everyStation) },
      { label: 'Counting every box equally', value: everyBox === null ? EN_DASH : signed(everyBox), note: 'what this site does' },
    ]);

    const total = boxes.reduce((sum, box) => sum + box.stations, 0);
    const occupied = boxes.filter((box) => box.stations > 0);
    const empty = boxes.filter((box) => box.stations === 0);
    if (occupied.length === 0) {
      result.textContent = 'With no stations there is nothing to average. Add one to bring a box back.';
      return;
    }
    const fullest = occupied.reduce((most, box) => (box.stations > most.stations ? box : most));
    const share = Math.round((fullest.stations / total) * 100);
    const boxShare = Math.round(100 / occupied.length);
    const sentences = [];
    if (occupied.length === 1) {
      sentences.push(`${fullest.name} is the only box with a station, so both averages are its ${plain(fullest.change)}.`);
    } else if (share === boxShare) {
      sentences.push('The stations are spread evenly over the boxes, so the two averages agree.');
    } else {
      sentences.push(`${fullest.name} has ${fullest.stations} of the ${total} stations. It makes up ${share}% of the average that counts every station, `
        + `and ${boxShare}% of the one that counts every box.`);
    }
    if (empty.length) {
      const names = empty.map((box) => box.name).join(' and ').replace(/ and (?=.* and )/g, ', ');
      sentences.push(`${names} ${empty.length > 1 ? 'have' : 'has'} no stations and ${empty.length > 1 ? 'are' : 'is'} left out of both.`);
    }
    result.textContent = sentences.join(' ');
  };
  return draw;
}

/* ---------- Boxes near the poles are smaller ---------- */

function areaExample(root) {
  const { figure, part, stats, result } = setUp(root, 'demo-area');
  const SIZE = 5;
  const slider = figure.querySelector('#area-lat');
  const svg = svgElement('svg', { viewBox: '0 0 360 180', role: 'img' });
  part('plot').append(svg);

  // One row of 72 boxes for each 5° of latitude. A box keeps its height and
  // narrows with the cosine of its latitude, as it does on the globe.
  const rows = [];
  for (let lat = 90 - SIZE / 2; lat > -90; lat -= SIZE) {
    const width = SIZE * Math.cos((lat * Math.PI) / 180);
    let d = '';
    for (let column = 0; column < 360 / SIZE; column++) {
      const left = 180 + (column - 180 / SIZE) * width;
      d += `M${(left + width * 0.07).toFixed(2)},${(90 - lat - SIZE / 2 + 0.3).toFixed(2)}h${(width * 0.86).toFixed(2)}v${SIZE - 0.6}h${(-width * 0.86).toFixed(2)}z`;
    }
    rows.push({ lat, path: svgElement('path', { d, 'stroke-width': 0.5 }, svg) });
  }

  // One box at the equator beside one from the chosen row, to the same scale.
  const pairBox = (className) => {
    const shape = element('span', { className: `pair-shape ${className}` });
    const name = element('span', { className: 'pair-name' });
    return { shape, name, holder: element('div', { className: 'pair-box' }, [shape, name]) };
  };
  const atEquator = pairBox('');
  const atRow = pairBox('chosen');
  atEquator.name.textContent = 'At the equator';
  part('pair').replaceChildren(atEquator.holder, atRow.holder);

  const band = (lat) => {
    const south = lat - SIZE / 2;
    const north = lat + SIZE / 2;
    return lat > 0 ? `${south}${EN_DASH}${north}°N` : `${-north}${EN_DASH}${-south}°S`;
  };

  const draw = (theme) => {
    const chosen = Number(slider.value);
    const name = band(chosen);
    figure.querySelector('#area-lat-value').textContent = name;
    for (const { lat, path } of rows) {
      path.setAttribute('fill', lat === chosen ? theme.series.raw : theme.axis);
      path.setAttribute('stroke', lat === chosen ? theme.ink : 'none');
    }
    svg.setAttribute('aria-label', `Every 5° box on the globe drawn at its true width, widest at the equator and narrowing to a point at each pole. The row at ${name} is picked out.`);

    const shape = boxShape(chosen, SIZE);
    atRow.shape.style.setProperty('--share', shape.weight);
    atRow.name.textContent = `At ${name}`;
    const km = (value) => `${Math.round(value).toLocaleString('en-US')}\u00a0km`;
    showStats(stats, [
      { label: 'South to north', value: km(shape.heightKm) },
      { label: 'West to east', value: km(shape.widthKm) },
      { label: 'Counts for', value: `${Math.round(shape.weight * 100)}%`, note: 'of a box at the equator' },
    ]);
    result.textContent = Math.abs(chosen) < SIZE
      ? `The boxes at ${name} touch the equator. They are the largest there are, and the yardstick for the rest.`
      : `It takes ${formatNumber(1 / shape.weight, 1)} boxes at ${name} to cover as much ground as one box at the equator.`;
  };

  slider.addEventListener('input', () => draw(readTheme()));
  // Clicking a row in the picture picks it, the same as the slider. A finger
  // dragged over the picture scrolls the page, so only a mouse picks by dragging.
  const pick = (event) => {
    const bounds = svg.getBoundingClientRect();
    const lat = 90 - ((event.clientY - bounds.top) / bounds.height) * 180;
    const centre = Math.floor(lat / SIZE) * SIZE + SIZE / 2;
    slider.value = Math.max(Number(slider.min), Math.min(Number(slider.max), centre));
    draw(readTheme());
  };
  svg.addEventListener('click', pick);
  svg.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse' && event.buttons === 1) pick(event);
  });
  return draw;
}

/* ---------- Warming is measured along a straight line ---------- */

function trendExample(root, source) {
  const { figure, part, stats, result } = setUp(root, 'demo-trend');
  const SHORTEST = 10;
  const plot = dataPlot(part('plot'), source, { label: '', shape: SINGLE });
  const from = figure.querySelector('#trend-from');
  const to = figure.querySelector('#trend-to');
  let mark = null;

  const choose = (first, last) => {
    from.value = first;
    to.value = last;
    draw(readTheme());
  };

  const draw = (theme) => {
    const data = plot.ready();
    from.disabled = !data;
    to.disabled = !data;
    if (!data) return;

    const first = data.first_year;
    const last = data.last_complete_year;
    if (!mark) {
      from.min = first;
      from.max = last - SHORTEST;
      to.min = first + SHORTEST;
      to.max = last;
      to.value = last;
      const spans = [
        { name: `Since ${first}`, from: first, to: last },
        { name: 'Since 1950', from: 1950, to: last },
        { name: 'Since 1980', from: 1980, to: last },
        { name: `1998${EN_DASH}2012`, from: 1998, to: 2012 },
      ];
      mark = choiceButtons(
        part('spans'), spans,
        (span) => span.from === Number(from.value) && span.to === Number(to.value),
        (span) => choose(span.from, span.to),
      );
    }
    const start = Number(from.value);
    const end = Number(to.value);
    figure.querySelector('#trend-from-value').textContent = start;
    figure.querySelector('#trend-to-value').textContent = end;
    mark();

    const years = yearsFrom(first, last);
    const values = globalRawYearly(data, BASELINE);
    const inSpan = (year) => year >= start && year <= end;
    const chosen = values.map((value, i) => (inSpan(years[i]) ? value : null));
    const fit = linearTrend(years, chosen);
    const line = years.map((year) => (inSpan(year) ? fit.at(year) : null));
    // The ± is on the slope, so the lines it allows pivot about the middle of the span and fan out towards its ends.
    const middle = (fit.firstYear + fit.lastYear) / 2;
    const reach = (year) => ((fit.interval ?? 0) / 10) * Math.abs(year - middle);
    plot.chart.update({
      label: `Line chart of global temperature from raw readings, with the best-fitting straight line through ${start} to ${end}.`,
      xs: years,
      labels: years.map(String),
      domain: [first, last],
      spans: [{ from: start, to: end }],
      bands: [{
        color: theme.ink,
        opacity: 0.16,
        low: line.map((value, i) => (value === null ? null : value - reach(years[i]))),
        high: line.map((value, i) => (value === null ? null : value + reach(years[i]))),
      }],
      layers: [
        { id: 'all', color: theme.series.raw, kind: 'annual', values, faded: true },
        { id: 'chosen', color: theme.series.raw, kind: 'annual', values: chosen },
        { id: 'fit', color: theme.ink, kind: 'annual', values: line },
      ],
      rows: [
        { name: 'Yearly value', color: theme.series.raw, values },
        { name: 'Straight line', color: theme.ink, values: line, mark: false },
      ],
    }, theme);

    const length = fit.lastYear - fit.firstYear;
    const rise = (fit.perDecade * length) / 10;
    showStats(stats, [
      {
        label: 'Change per decade',
        value: `${formatNumber(fit.perDecade, 2, { sign: true })} ${PLUS_MINUS} ${formatNumber(fit.interval, 2)}${DEGREES}`,
      },
      { label: `Rise along the line, ${start}${EN_DASH}${end}`, value: signed(rise) },
    ]);
    result.textContent = fit.interval > Math.abs(fit.perDecade)
      ? `Over these ${length} years the ${PLUS_MINUS} is larger than the trend: the shaded wedge has room for a line that slopes down. A span this short can’t say on its own whether it warmed or cooled.`
      : `${formatNumber(fit.perDecade, 2, { sign: true })}${DEGREES} a decade for ${length} years comes to ${signed(rise)}.`;
  };

  // The two ends push each other along rather than cross.
  from.addEventListener('input', () => {
    if (Number(to.value) - Number(from.value) < SHORTEST) to.value = Number(from.value) + SHORTEST;
    draw(readTheme());
  });
  to.addEventListener('input', () => {
    if (Number(to.value) - Number(from.value) < SHORTEST) from.value = Number(to.value) - SHORTEST;
    draw(readTheme());
  });
  return draw;
}

/* ---------- An adjustment removes a jump the weather didn't cause ---------- */

function adjustmentExample(root) {
  const { figure, part, stats, result } = setUp(root, 'demo-adjustment');
  const FIRST = 1950;
  const LAST = 2020;
  const PER_DECADE = 0.2;
  const moveYear = figure.querySelector('#move-year');
  const moveJump = figure.querySelector('#move-jump');
  const correct = figure.querySelector('#move-correct');
  const correctedKey = part('corrected-key');
  const station = createChart(part('plot-station'), { label: '', shape: STACKED });
  const gap = createChart(part('plot-difference'), { label: '', shape: STACKED });
  // Axes wide enough for the largest jump either way, so the lines move and the axes don't.
  const largest = Number(moveJump.max);
  const still = movedStation(FIRST, LAST, PER_DECADE, FIRST, 0);
  const [lowest, highest] = extent([still.station]);
  let on = false;

  const draw = (theme) => {
    const year = Number(moveYear.value);
    const jump = Number(moveJump.value);
    figure.querySelector('#move-year-value').textContent = year;
    figure.querySelector('#move-jump-value').textContent = signed(jump, 1);
    correct.setAttribute('aria-pressed', String(on));
    correctedKey.hidden = !on;

    const { years, neighbours, station: reported } = movedStation(FIRST, LAST, PER_DECADE, year, jump);
    const index = year - FIRST;
    const measured = jumpAt(difference(reported, neighbours), index);
    const corrected = removeJump(reported, index, measured);
    const shared = {
      xs: years,
      labels: years.map(String),
      domain: [FIRST, LAST],
      events: [{ at: year - 0.5, label: 'Station moves' }],
    };
    const lines = (asReported, asCorrected, others = []) => {
      const list = [{ id: 'raw', name: 'As reported', color: theme.series.raw, kind: 'annual', values: asReported }];
      if (on) list.unshift({ id: 'adjusted', name: 'After correction', color: theme.series.adjusted, kind: 'annual', values: asCorrected });
      return { layers: [...others, ...list], rows: [...list].reverse().concat(others) };
    };
    station.update({
      ...shared,
      ...lines(reported, corrected, [{ id: 'neighbours', name: 'Neighbours', color: theme.secondary, kind: 'annual', values: neighbours, thin: true }]),
      label: 'Line chart of the station’s yearly anomalies beside the average of its neighbours, as reported and after correction.',
      range: [lowest - largest, highest + largest],
    }, theme);
    gap.update({
      ...shared,
      ...lines(difference(reported, neighbours), difference(corrected, neighbours)),
      label: 'Line chart of the station minus the average of its neighbours, as reported and after correction.',
      range: [-largest - 0.4, largest + 0.4],
    }, theme);

    const perDecade = (values) => signed(linearTrend(years, values).perDecade);
    showStats(stats, [
      { label: 'Neighbours', value: perDecade(neighbours), color: theme.secondary },
      { label: 'Station as reported', value: perDecade(reported), color: theme.series.raw },
      { label: 'Station after correction', value: on ? perDecade(corrected) : EN_DASH, color: theme.series.adjusted },
    ]);

    if (jump === 0) {
      result.textContent = on
        ? `With no jump the step measures ${signed(measured)}, which is only the weather. The correction changes next to nothing.`
        : 'With no jump, the station and its neighbours tell the same story and the lower chart stays flat.';
    } else if (on) {
      result.textContent = `The step in the lower chart measures ${signed(measured)}. Shifting every reading before ${year} by that much `
        + `brings the station into line with its neighbours, and the lower chart is flat again. `
        + `The station now warms ${perDecade(corrected)} a decade against their ${perDecade(neighbours)}.`;
    } else {
      result.textContent = `The move leaves a step of about ${signed(measured, 1)} in the lower chart, where the shared weather cancels out. `
        + `As reported, the station ${jump < 0 ? 'shows less warming than' : 'shows more warming than'} its neighbours. Press “Correct the jump” to take the step out.`;
    }
  };

  for (const control of [moveYear, moveJump]) control.addEventListener('input', () => draw(readTheme()));
  correct.addEventListener('click', () => {
    on = !on;
    draw(readTheme());
  });
  return draw;
}

/**
 * Build every example inside `root`. `source` hands over the site's data once
 * it has loaded: { data(), failed() }. Call render() again when the data
 * arrives or the theme changes.
 */
export function createExplainer(root, source) {
  const examples = [
    anomalyExample(root),
    sampleExample(root),
    stationsExample(root),
    baselineExample(root, source),
    boxesExample(root),
    areaExample(root),
    trendExample(root, source),
    adjustmentExample(root),
  ];
  const render = () => {
    const theme = readTheme();
    for (const draw of examples) draw(theme);
  };
  render();
  return { render };
}
