// The story page: fills in the copy, then draws each Simple World figure from its slice of
// public/data/world/story.json. Nothing scientific is computed here. A control, a beat of the text or
// a moment of an animation only chooses which precomputed slice to show.
//
// How a figure follows the text, and what happens to a reader's own choices when the page scrolls,
// is set out at the top of scene.js.

import { applyCopy, format, loadContent, onCopyChange, refresh, render, review, setData, text } from './content.js';
import { load } from './data.js';
import { colours, drawWorld, dumbbell, plot, redrawAll, register, scatter } from './draw.js';
import { initEarth } from './earth.js';
import { $, fillTable as table, lineLegend as legend, pressed } from './parts.js';
import { onFirstView, onReachedTop, onScrolledPast, player, reducedMotion, relayoutScenes, scene, tween } from './scene.js';

// Where each landmass's name sits on the map, in degrees. A name moves aside when a station is there.
const LABEL_AT = { Westland: [-118, -5], Eastland: [82, 62], Southland: [-4, -58], 'Outer Isle': [132, -72] };

let world;
let regions;

/** The named parts of a figure, found once: a layout may later move some of them out of the figure. */
const parts = (root) => {
  const found = new Map([...root.querySelectorAll('[data-role]')].map((element) => [element.dataset.role, element]));
  return (role) => found.get(role);
};
const make = (tag, className, content) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
};

function positionIn(station, year) {
  let current = station.positions[0];
  for (const position of station.positions) if (position.fromYear <= year) current = position;
  return current;
}

function stationsIn(year) {
  return world.stations.filter((station) => station.start <= year).map((station) => {
    const { lat, lon } = positionIn(station, year);
    return { id: station.id, name: station.name, lat, lon, baseline: station.baseline };
  });
}

/** A play button for something that plays through a range: it says what pressing it will do. */
function playButton(button, playing, ended) {
  render(button, playing ? 'story.pause' : ended ? 'story.replay' : 'story.play');
}

/**
 * Wire a slider and a play button to a range of values. Plays once by itself when first seen.
 * `after` is the passage that says what the demonstration showed. Where it sits beside the figure it is
 * held back until the reader has seen the figure play through, used a control, or scrolled on.
 */
function playable({ slider, button, canvas, ms, show, delay = 0, after = null }) {
  const from = Number(slider.min);
  const to = Number(slider.max);
  let touched = false;
  const release = () => after?.classList.remove('held');
  const run = player({
    from, to, ms,
    show(value) {
      slider.value = value;
      show(value);
    },
    changed: (playing) => {
      const ended = Number(slider.value) >= to;
      playButton(button, playing, ended);
      if (!playing && ended) release();
    },
  });
  slider.addEventListener('input', () => {
    touched = true;
    release();
    run.pause();
    run.set(Number(slider.value));
    playButton(button, false, Number(slider.value) >= to);
  });
  button.addEventListener('click', () => {
    touched = true;
    release();
    run.toggle();
  });
  playButton(button, false, false);
  onCopyChange(() => playButton(button, run.playing, Number(slider.value) >= to));
  if (!reducedMotion()) {
    after?.classList.add('held');
    onFirstView(canvas, () => setTimeout(() => { if (!touched) run.play(); }, delay), 0.7);
    if (after) onScrolledPast(canvas.closest('figure'), release, 0.6);
  }
  return run;
}

// ---------------------------------------------------------------- opening map

function heroFigure() {
  const slider = $('world-year');
  const draw = register(() => {
    const year = Number(slider.value);
    const stations = stationsIn(year);
    $('hero-year').textContent = year;
    $('world-year-out').textContent = year;
    drawWorld($('hero-map'), {
      regions,
      regionLabels: true,
      equatorLabel: text('figures.world-intro.equator'),
      stations: stations.map((station) => ({ ...station, labelled: stations.length <= 4 })),
    });
    $('hero-map').setAttribute('aria-label', stations.length <= 4
      ? text('figures.world-intro.alt', { year, names: stations.map((station) => station.name).join(', ') })
      : text('figures.world-intro.altMany', { year, count: stations.length }));
  });
  playable({ slider, button: $('world-play'), canvas: $('hero-map'), ms: 9000, show: draw, delay: 1400 });
}

// ---------------------------------------------------------------- a colder place enters the record

const ANOMALY_BEATS = [
  { newcomer: false, mode: 'absolute', usual: false },
  { newcomer: true, mode: 'absolute', usual: false },
  { newcomer: true, mode: 'absolute', usual: true },
  { newcomer: true, mode: 'anomaly', usual: false },
  { newcomer: true, mode: 'anomaly', usual: false },
];
// On a narrow screen: the map event, then the bars against their ticks, then the bars re-measured, which
// is the working figure. See scene.js for what a group is.
const ANOMALY_GROUPS = [
  { last: 1, crop: 'no-bars' },
  { last: 2, crop: 'no-map no-metric' },
  { last: 4, slot: 3, crop: 'no-map' },
];
const ANOMALY_VIEW = { lonWest: -180, lonEast: 180, latSouth: -30, latNorth: 78 };
const ABSOLUTE_TOP = 30;     // °C at the right-hand end of the recorded scale
const ANOMALY_SPAN = 1.2;    // °C either side of zero on the anomaly scale

function anomalyScene(root, { control, live }) {
  const at = parts(root);
  const figure = world.anomaly;
  const year = figure.year;
  const places = Object.fromEntries(stationsIn(year).map((station) => [station.id, station]));
  // Eastland's name moves south here: Northhaven is labelled where it usually sits.
  const anomalyRegions = regions.map((region) => (region.name === 'Eastland' ? { ...region, label: [64, 38] } : region));
  const bars = at('bars');
  const rows = figure.stations.map((station) => {
    const row = make('div', 'bar-row');
    const track = make('div', 'bar-track');
    const zero = make('span', 'zero');
    const usual = make('span', 'usual-mark');
    const fill = make('span', 'bar-fill');
    track.append(zero, fill, usual);
    const value = make('span', 'bar-val');
    row.append(make('span', '', station.name), track, value);
    return { station, row, zero, usual, fill, value };
  });
  bars.replaceChildren(...rows.map((each) => each.row));
  let stop = () => {};
  let swap = null;

  const drawMap = (state, pulse) => {
    if (!at('map').offsetParent) return;      // left out of this copy of the figure
    const shown = figure.stations.filter((station) => state.newcomer || station.id !== figure.newcomer);
    drawWorld(at('map'), {
      regions: anomalyRegions, window: ANOMALY_VIEW, regionLabels: true,
      stations: shown.map((station) => ({ ...places[station.id], labelled: true })),
      pulses: pulse === null ? [] : [{ ...places[figure.newcomer], t: pulse }],
    });
    at('map').setAttribute('aria-label', text('figures.anomaly.alt', {
      count: shown.length, names: shown.map((station) => station.name).join(', '),
    }));
  };

  const fillBars = (state) => {
    const absolute = state.mode === 'absolute';
    bars.classList.toggle('show-usual', absolute && state.usual);
    at('usual-key').toggleAttribute('data-off', !(absolute && state.usual));
    for (const { station, row, zero, usual, fill, value } of rows) {
      const left = station.id === figure.newcomer && !state.newcomer;
      const shown = absolute ? station.absoluteC : station.anomalyC;
      row.classList.toggle('left-out', left);
      zero.hidden = absolute;
      usual.style.left = `${(station.usualC / ABSOLUTE_TOP) * 100}%`;
      fill.className = absolute ? 'bar-fill' : shown < 0 ? 'bar-fill cool' : 'bar-fill warm';
      const share = absolute ? (shown / ABSOLUTE_TOP) * 100 : (Math.min(ANOMALY_SPAN, Math.abs(shown)) / ANOMALY_SPAN) * 50;
      fill.style.width = `${left ? 0 : share}%`;
      fill.style.left = `${absolute || shown >= 0 ? (absolute ? 0 : 50) : 50 - (left ? 0 : share)}%`;
      value.textContent = left ? '\u2014' : format(shown, absolute ? 'c1' : 'd2');
    }
    render(at('scale'), absolute ? 'figures.anomaly.scaleAbsolute' : 'figures.anomaly.scaleAnomaly');
    const mean = state.newcomer ? figure.withAll : figure.withoutNewcomer;
    render(at('mean-label'), state.newcomer ? 'figures.anomaly.mean4' : 'figures.anomaly.mean3');
    at('mean').textContent = absolute ? format(mean.absoluteC, 'c1') : format(mean.anomalyC, 'd2');
    if (!live) return;
    at('include').checked = state.newcomer;
    pressed(at('absolute'), absolute);
    pressed(at('anomaly'), !absolute);
  };

  const renderScene = (animate, before) => {
    const state = control.state();
    stop();
    clearTimeout(swap);
    bars.classList.remove('swapping');
    // The newcomer's arrival is marked by a ring that opens once around it.
    const arrives = animate && before && !before.newcomer && state.newcomer;
    if (arrives) stop = tween(900, (t) => drawMap(state, t));
    else drawMap(state, null);
    // A change of scale fades the bars out, swaps them, and fades them back.
    if (animate && before && before.mode !== state.mode && !reducedMotion()) {
      bars.classList.add('swapping');
      swap = setTimeout(() => {
        fillBars(state);
        bars.classList.remove('swapping');
      }, 190);
    } else fillBars(state);
  };

  if (live) {
    const announce = () => {
      const state = control.state();
      const mean = state.newcomer ? figure.withAll : figure.withoutNewcomer;
      at('status').textContent = text('figures.anomaly.status', {
        label: text(state.newcomer ? 'figures.anomaly.mean4' : 'figures.anomaly.mean3'),
        value: state.mode === 'absolute' ? format(mean.absoluteC, 'c1') : format(mean.anomalyC, 'd2'),
      });
    };
    const choose = (patch) => {
      const before = control.state();
      control.choose(patch);
      renderScene(true, before);
      announce();
    };
    at('include').addEventListener('change', (event) => choose({ newcomer: event.target.checked }));
    at('absolute').addEventListener('click', () => choose({ mode: 'absolute' }));
    at('anomaly').addEventListener('click', () => choose({ mode: 'anomaly', usual: false }));
  }
  return renderScene;
}

// ---------------------------------------------------------------- a thermometer tells a different story

const ALL_THREE = ['HL', 'BM', 'FR'];
const HOMOGENIZATION_BEATS = [
  { view: 'recorded', shown: ['HL'], found: false, revealed: false },
  { view: 'recorded', shown: ALL_THREE, found: false, revealed: false },
  { view: 'differences', shown: ALL_THREE, found: false, revealed: false },
  { view: 'differences', shown: ALL_THREE, found: true, revealed: false },
  { view: 'differences', shown: ALL_THREE, found: true, revealed: true },
  { view: 'adjusted', shown: ALL_THREE, found: true, revealed: true },
];
// On a narrow screen, the three events: the neighbours arrive, the differences show the step (and the
// sentence under the chart marks where it was found), and the record is adjusted.
const HOMOGENIZATION_GROUPS = [
  { last: 1, crop: 'no-metric' },
  { last: 3, slot: 2, auto: 2, crop: 'no-truth' },
  { last: 5 },
];

function homogenizationScene(root, { control, live }) {
  const at = parts(root);
  const C = colours();
  const figure = world.homogenization;
  const firstYear = figure.years[0];
  const canvas = at('chart');
  const buttons = [...root.querySelectorAll('[data-view]')];
  const metrics = root.querySelector('.metric-pair');
  const look = { HL: { colour: C.recon, width: 2.3 }, BM: { colour: C.truth }, FR: { colour: C.naive, dashed: true } };
  const key = { HL: 'figures.homogenization.hl', BM: 'figures.homogenization.bm', FR: 'figures.homogenization.fr' };
  const pairs = [
    { id: 'BM-FR', key: 'figures.homogenization.bm-fr', colour: C.naive, dashed: true },
    { id: 'HL-FR', key: 'figures.homogenization.hl-fr', colour: C.truth },
    { id: 'HL-BM', key: 'figures.homogenization.hl-bm', colour: C.recon, width: 2.3 },
  ];
  const span = (lists) => {
    const every = lists.flat().filter((value) => value !== null);
    return { min: Math.floor(Math.min(...every) * 2) / 2, max: Math.ceil(Math.max(...every) * 2) / 2 };
  };
  const recordedRange = span([...Object.values(figure.recorded), figure.adjusted.HL]);
  const differenceRange = span(pairs.map((pair) => figure.differences[pair.id].annual));
  let stop = () => {};

  const draw = (state, t, before) => {
    const fresh = !before || before.view !== state.view;
    if (state.view === 'differences') {
      const found = figure.detection;
      plot(canvas, pairs.map((pair) => ({
        values: figure.differences[pair.id].annual, colour: pair.colour, dashed: pair.dashed, width: pair.width,
        reveal: fresh ? t : 1,
      })), {
        first: firstYear, ...differenceRange, unit: text('figures.homogenization.unitDifference'),
        events: state.found ? [{ year: found.year + (found.month - 1) / 12,
          label: `${text('figures.homogenization.found')}: ${format(found.month, 'month')} ${found.year}` }] : [],
      });
      return;
    }
    const adjusted = state.view === 'adjusted';
    // Adjusting Hilltown slides its earlier years up to meet the later ones. Coming from the
    // differences, the records are drawn back in first, so the slide is seen from where it starts.
    const fromDifferences = adjusted && before?.view === 'differences';
    const enter = fromDifferences ? Math.min(1, t / 0.4) : t;
    const slide = !adjusted || !before || before.view === 'adjusted' ? 1
      : fromDifferences ? Math.max(0, (t - 0.45) / 0.55) : before.view === 'recorded' ? t : 1;
    const hilltown = adjusted
      ? figure.recorded.HL.map((value, i) => (value === null ? null : value + (figure.adjusted.HL[i] - value) * slide))
      : figure.recorded.HL;
    const entering = (id) => (fresh && before?.view !== (adjusted ? 'recorded' : 'adjusted')) || !before?.shown.includes(id);
    const series = ['BM', 'FR'].map((id) => ({
      values: figure.recorded[id], ...look[id], hidden: !state.shown.includes(id), reveal: entering(id) ? enter : 1,
    }));
    if (adjusted && slide > 0) series.push({ values: figure.recorded.HL, colour: C.recon, width: 1.2, alpha: 0.32 });
    series.push({ values: hilltown, ...look.HL, reveal: entering('HL') ? enter : 1 });
    plot(canvas, series, {
      first: firstYear, ...recordedRange, unit: text('figures.homogenization.unit'),
      events: [{ year: figure.documented.year, label: text('figures.homogenization.move') }],
    });
  };

  const renderScene = (animate, before) => {
    const state = control.state();
    stop();
    const twoParts = animate && before && state.view === 'adjusted' && before.view === 'differences';
    if (animate && before) stop = tween(twoParts ? 1400 : 650, (t) => draw(state, t, before));
    else draw(state, 1, state);
    if (state.view === 'differences') {
      legend(at('legend'), [...pairs].reverse().map((pair) => ({ key: pair.key, colour: pair.colour, dashed: pair.dashed })));
      canvas.setAttribute('aria-label', text('figures.homogenization.altDifferences'));
    } else {
      legend(at('legend'), state.shown.map((id) => ({
        key: id === 'HL' && state.view === 'adjusted' ? 'figures.homogenization.hlAdjusted' : key[id],
        colour: look[id].colour, dashed: look[id].dashed,
      })));
      canvas.setAttribute('aria-label', state.view === 'adjusted' ? text('figures.homogenization.altAdjusted')
        : text('figures.homogenization.altRecorded', { names: state.shown.map((id) => text(key[id])).join(', ') }));
    }
    metrics.toggleAttribute('data-off', !state.found);
    at('estimate').textContent = state.found ? format(figure.detection.stepC, 'd2') : text('figures.homogenization.notYet');
    at('truth').textContent = state.revealed ? format(figure.evaluation.trueStepC, 'd2') : text('data.hidden');
    for (const button of buttons) pressed(button, button.dataset.view === state.view);
  };

  if (live) {
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const before = control.state();
        control.choose({ view: button.dataset.view, shown: ALL_THREE });
        renderScene(true, before);
        at('status').textContent = text('figures.homogenization.status', { view: button.textContent.toLowerCase() });
      });
    }
    const fillTable = () => table(at('table'), text('figures.homogenization.unit'),
      ['', text('figures.homogenization.hl'), text('figures.homogenization.bm'), text('figures.homogenization.fr'),
        text('figures.homogenization.hlAdjusted')],
      figure.years.map((year, i) => [year, format(figure.recorded.HL[i], 's2'), format(figure.recorded.BM[i], 's2'),
        format(figure.recorded.FR[i], 's2'), format(figure.adjusted.HL[i], 's2')]));
    fillTable();
    onCopyChange(fillTable);
  }
  return renderScene;
}

// ---------------------------------------------------------------- whose thermometers count?

const WEIGHTING_BEATS = [
  { mode: 'plain', shares: false, empty: false },
  { mode: 'plain', shares: true, empty: false },
  { mode: 'area', shares: true, empty: false },
  { mode: 'area', shares: true, empty: true },
];
// On a narrow screen: who has the say, then the grid and the two averages, then the cells left out.
const WEIGHTING_GROUPS = [
  { last: 1, crop: 'no-metric' },
  { last: 2, crop: 'no-shares' },
  { last: 3 },
];
const WEIGHTING_VIEW = { lonWest: -180, lonEast: 180, latSouth: -78, latNorth: 80 };

function weightingScene(root, { control, live }) {
  const at = parts(root);
  const figure = world.weighting;
  const { influence } = figure;
  const size = figure.gridDegrees;
  const occupiedCells = new Set(figure.grid.cells.map((cell) => `${cell.lonWest},${cell.latSouth}`));
  const occupied = (lon, lat) => occupiedCells.has(`${lon},${lat}`);
  // Land in a cell with no station: hatched, the mark used everywhere for "no value here".
  const emptyCells = [];
  for (let lon = -180; lon < 180; lon += size) {
    for (let lat = -90; lat < 90; lat += size) if (!occupied(lon, lat)) emptyCells.push({ lonWest: lon, latSouth: lat, value: null });
  }
  const say = Object.fromEntries(influence.stations.map((station) => [station.id, station]));
  // A dot's area follows its station's share of the average: equal shares, equal dots.
  const areaScale = (id) => (say[id] ? Math.sqrt(say[id].areaWeightedShare / say[id].plainShare) : 1);
  const stations = figure.stations.filter((station) => station.reporting);
  const canvas = at('map');
  const shares = at('shares');
  const modeButtons = [...root.querySelectorAll('[data-mode]')];
  const heading = make('div', 'shares-head');
  const headLabel = make('span');
  const headKey = make('span', 'usual-key');
  headKey.append(make('i', 'usual-mark'), make('span'));
  heading.append(headLabel, headKey);
  const rows = influence.regions.map((region) => {
    const row = make('div', 'bar-row');
    const name = make('span');
    name.append(make('span', '', region.name), make('small'));
    const track = make('div', 'bar-track');
    const fill = make('span', 'bar-fill plain');
    const tick = make('span', 'usual-mark');
    tick.style.left = `${region.landShare * 100}%`;
    track.append(fill, tick);
    const value = make('span', 'bar-val');
    row.append(name, track, value);
    return { region, row, fill, value, count: name.lastChild };
  });
  shares.replaceChildren(heading, ...rows.map((each) => each.row));
  let stop = () => {};

  const draw = (state, t, before) => {
    const area = state.mode === 'area';
    const turned = before && before.mode !== state.mode;
    // The grid settles over the stations first; only then do the dots change size. Going back, the reverse.
    const part = (from, to) => Math.min(1, Math.max(0, (t - from) / (to - from)));
    const grid = !turned ? (area ? 1 : 0) : area ? part(0, 0.5) : 1 - part(0.5, 1);
    const weight = !turned ? (area ? 1 : 0) : area ? part(0.45, 1) : 1 - part(0, 0.55);   // 0: one vote each, 1: by area
    const hatch = state.empty ? (before && !before.empty ? t : 1) : 0;
    drawWorld(canvas, {
      regions, window: WEIGHTING_VIEW, regionLabels: grid === 0,
      ...(grid > 0 ? { shading: { degrees: size, occupied, alpha: grid } } : {}),
      ...(hatch > 0 ? { cells: { degrees: size, list: emptyCells, alpha: hatch } } : {}),
      stations: stations.map((station) => ({
        ...station, kind: station.baseline === 'none' ? 'ring' : 'dot',
        scale: 1 + (areaScale(station.id) - 1) * weight,
      })),
    });
  };

  const renderScene = (animate, before) => {
    const state = control.state();
    const area = state.mode === 'area';
    stop();
    if (animate && before) stop = tween(before.mode !== state.mode ? 950 : 550, (t) => draw(state, t, before));
    else draw(state, 1, null);
    canvas.setAttribute('aria-label', text(area ? 'figures.weighting.altArea' : 'figures.weighting.altPlain'));
    shares.toggleAttribute('data-off', !state.shares);
    render(headLabel, area ? 'figures.weighting.shareArea' : 'figures.weighting.sharePlain');
    render(headKey.lastChild, 'figures.weighting.shareKey');
    for (const { region, fill, value, count } of rows) {
      const share = area ? region.areaWeightedShare : region.plainShare;
      fill.style.width = `${share * 100}%`;
      value.textContent = format(share, 'pct');
      render(count, 'figures.weighting.stationCount', { count: region.stations });
    }
    at('legend-cell').toggleAttribute('data-off', !area);
    at('legend-size').toggleAttribute('data-off', !area);
    at('station-mean').textContent = format(figure.stationMeanC, 'd2');
    at('area-mean').textContent = area ? format(figure.areaWeightedC, 'd2') : text('figures.weighting.pending');
    at('area-line').toggleAttribute('data-off', !area);
    at('station-line').classList.toggle('current', !area);
    at('area-line').classList.toggle('current', area);
    for (const button of modeButtons) pressed(button, button.dataset.mode === state.mode);
  };

  if (live) {
    for (const button of modeButtons) {
      button.addEventListener('click', () => {
        const before = control.state();
        const area = button.dataset.mode === 'area';
        control.choose({ mode: button.dataset.mode, shares: true, empty: area && before.empty });
        renderScene(true, before);
        at('status').textContent = text('figures.weighting.status', {
          label: text(area ? 'figures.weighting.areaLabel' : 'figures.weighting.stationLabel'),
          value: format(area ? figure.areaWeightedC : figure.stationMeanC, 'd2'),
        });
      });
    }
    const names = Object.fromEntries(world.stations.map((station) => [station.id, station.name]));
    const fillTable = () => table(at('table'), text('figures.weighting.areaLabel'),
      [text('figures.weighting.tableCell'), text('figures.weighting.tableStations'), text('figures.weighting.tableMean'),
        text('figures.weighting.tableArea')],
      figure.grid.cells.map((cell) => [
        `${format(cell.latSouth, 'lat')} to ${format(cell.latSouth + size, 'lat')}, ${cell.lonWest}\u00b0 to ${cell.lonWest + size}\u00b0`,
        cell.stations.map((id) => names[id]).join(', '),
        format(cell.meanC, 's2'),
        (cell.landAreaKm2 / 1e6).toFixed(2),
      ]));
    fillTable();
    onCopyChange(fillTable);
  }
  return renderScene;
}

/** The same two averages in three runs that differ only in where the long-term change falls. */
function weightingCompare() {
  const { patterns } = world.weighting;
  const stations = world.weighting.stations.filter((station) => station.reporting)
    .map((station) => ({ ...station, kind: 'dot', scale: 0.42 }));
  const maps = patterns.order.map((id) => {
    const holder = make('div', 'multiple');
    const canvas = make('canvas');
    canvas.width = 220;
    canvas.height = 110;
    canvas.setAttribute('role', 'img');
    const name = make('span', 'multiple-name');
    holder.append(canvas, name);
    return { id, holder, canvas, name };
  });
  $('weight-patterns').replaceChildren(...maps.map((each) => each.holder));

  register(() => {
    for (const { id, canvas, name } of maps) {
      const pattern = patterns.byId[id];
      render(name, `figures.weighting.pattern.${id}`);
      // The shape of the change only: shaded from least to most, with no scale and no numbers.
      drawWorld(canvas, {
        regions, stations,
        cells: { degrees: pattern.builtIn.cellDegrees, scale: patterns.scaleC,
          list: pattern.builtIn.cells.map((cell) => ({ ...cell, value: cell.changeC })) },
      });
      canvas.setAttribute('aria-label', text('figures.weighting.compare.mapAlt', { name: name.textContent }));
    }
    const rows = patterns.order.map((id) => {
      const pattern = patterns.byId[id];
      return {
        label: text(`figures.weighting.pattern.${id}`), a: pattern.stationMeanC, b: pattern.areaWeightedC,
        note: text('figures.weighting.compare.gap', { gap: format(pattern.gapC, 'a2') }),
      };
    });
    dumbbell($('weight-compare'), rows, { unit: text('figures.weighting.compare.unit') });
    $('weight-compare').setAttribute('aria-label', text('figures.weighting.compare.alt', {
      rows: rows.map((row) => text('figures.weighting.compare.row', {
        name: row.label, station: format(row.a, 'd2'), area: format(row.b, 'd2'),
      })).join(' '),
    }));
  });
}

// ---------------------------------------------------------------- move the grid

function gridShiftFigure() {
  const figure = world.gridShift;
  const slider = $('grid-shift');
  const view = figure.window;
  const size = figure.gridDegrees;
  const stations = figure.stations.filter((station) => station.reporting)
    .map((station) => ({ ...station, kind: station.baseline === 'none' ? 'ring' : 'dot' }));

  const draw = register(() => {
    const shift = Number(slider.value);
    const entry = figure.shifts[shift];
    const occupied = new Set(entry.cells.map((cell) => `${cell.lonWest},${cell.latSouth}`));
    $('grid-out').textContent = `${shift}\u00b0`;
    drawWorld($('grid-map'), {
      regions, window: view, stations,
      shading: { degrees: size, shift, occupied: (lon, lat) => occupied.has(`${lon},${lat}`) },
    });
    const inView = entry.cells.filter((cell) => cell.lonWest < view.lonEast && cell.lonWest + size > view.lonWest
      && cell.latSouth < view.latNorth && cell.latSouth + size > view.latSouth).length;
    $('grid-map').setAttribute('aria-label', text('figures.grid-shift.alt', { shift, occupied: inView }));
    $('grid-value').textContent = format(entry.areaWeightedC, 'd2');
  });
  playable({
    slider, button: $('grid-play'), canvas: $('grid-map'), ms: 6000, show: draw,
    after: $('grid-after'),
  });
}

// ---------------------------------------------------------------- the withheld station

const WITHHELD_BEATS = [
  { id: 'HL', links: false, estimate: false, revealed: false },
  { id: 'HL', links: true, estimate: true, revealed: false },
  { id: 'HL', links: true, estimate: true, revealed: true },
  { id: 'WP', links: true, estimate: true, revealed: false },
  { id: 'WP', links: true, estimate: true, revealed: false },
];
// On a narrow screen: the prediction, with the sentence under the map putting the reading back; then
// the working figure, opening on a station that cannot be estimated.
const WITHHELD_GROUPS = [
  { last: 2, slot: 1, place: 'end', auto: 1 },
  { last: 4, slot: 3, fresh: true },
];

function withheldScene(root, { control, live }) {
  const at = parts(root);
  const figure = world.withheld;
  const byId = Object.fromEntries(figure.stations.map((station) => [station.id, station]));
  const zoom = world.gridShift.window;
  const canvas = at('map');
  let stop = () => {};
  let view = null;      // the map as last drawn, to tell which station a tap is on

  const draw = (state, t, before) => {
    const target = byId[state.id];
    const estimated = target.status === 'estimated';
    const used = estimated && state.links ? target.neighbours : [];
    const usedIds = new Set(used.map((each) => each.id));
    const growing = before && (before.id !== state.id || !before.links) ? t : 1;
    view = drawWorld(canvas, {
      regions,
      window: target.region === 'east' ? zoom : undefined,
      links: used.map((each) => [target.lon, target.lat, byId[each.id].lon, byId[each.id].lat, each.weight, growing]),
      stations: figure.stations.filter((station) => station.id !== target.id).map((station) => ({
        ...station, kind: usedIds.has(station.id) ? 'used' : station.baseline === 'none' ? 'ring' : 'dot',
      })).concat([{ ...target, kind: state.revealed ? 'selected' : 'hidden', labelled: true }]),
    });
  };

  const renderScene = (animate, before) => {
    const state = control.state();
    const target = byId[state.id];
    const estimated = target.status === 'estimated';
    stop();
    if (animate && before) stop = tween(650, (t) => draw(state, t, before));
    else draw(state, 1, null);
    canvas.setAttribute('aria-label', !state.links ? text('figures.withheld.altHidden', { name: target.name })
      : estimated ? text('figures.withheld.alt', { name: target.name, count: target.neighbours.length })
        : text('figures.withheld.altNone', { name: target.name }));

    const count = estimated ? target.neighbours.length : 0;
    render(at('estimate-label'), estimated && state.links ? 'figures.withheld.estimate' : 'figures.withheld.estimateNone', { count });
    at('estimate').textContent = !state.estimate ? '\u2014' : estimated ? format(target.estimateC, 'd2') : text('data.noEstimate');
    const noBaseline = target.recordedC === null;
    at('observed').textContent = !state.revealed ? text('data.hidden')
      : noBaseline ? text('data.noValue') : format(target.recordedC, 'd2');
    const why = at('why');
    if (state.estimate && !estimated) {
      render(why, target.status === 'too-few-neighbours' ? 'figures.withheld.tooFew' : 'figures.withheld.incomplete',
        { found: target.neighboursInRadius, needed: figure.minNeighbours, radius: target.radiusKm });
    } else if (state.revealed && noBaseline) render(why, 'figures.withheld.noBaseline', { name: target.name });
    else if (state.revealed && target.errorC !== null) render(why, 'figures.withheld.missed', { error: format(target.errorC, 'd2') });
    else {
      why.removeAttribute('data-copy');
      why.replaceChildren();
    }

    if (!live) return;
    at('select').value = state.id;
    pressed(at('reveal'), state.revealed);
    render(at('reveal'), state.revealed ? 'figures.withheld.conceal' : 'figures.withheld.reveal');
    table(at('table'), `${target.name}: ${text('figures.withheld.estimateNone').toLowerCase()}`,
      [text('figures.withheld.tableNeighbour'), text('figures.withheld.tableDistance'), text('figures.withheld.tableAnomaly'),
        text('figures.withheld.tableWeight')],
      estimated ? target.neighbours.map((each) => [byId[each.id].name, format(each.distanceKm, 'int'),
        format(each.anomalyC, 's2'), each.weight.toFixed(2)]) : [[text('data.noEstimate'), '', '', '']]);
  };

  if (live) {
    const select = at('select');
    select.id = 'withheld-select';
    at('select-label').htmlFor = select.id;
    const fillSelect = () => {
      const group = (groupKey, members) => {
        const element = document.createElement('optgroup');
        element.label = text(groupKey);
        element.append(...members.map((station) => {
          const option = document.createElement('option');
          option.value = station.id;
          option.textContent = station.name;
          return option;
        }));
        return element;
      };
      select.replaceChildren(
        group('figures.withheld.groupEast', figure.stations.filter((station) => station.region === 'east')),
        group('figures.withheld.groupElsewhere', figure.stations.filter((station) => station.region !== 'east')),
      );
      select.value = control.state().id;
    };
    fillSelect();
    onCopyChange(fillSelect);
    const choose = (patch) => {
      const before = control.state();
      control.choose(patch);
      renderScene(true, before);
      const state = control.state();
      const target = byId[state.id];
      at('status').textContent = text('figures.withheld.status', {
        name: target.name,
        estimate: target.status === 'estimated' ? format(target.estimateC, 'd2') : text('data.noEstimate'),
        reading: !state.revealed ? text('data.hidden') : format(target.recordedC, 'd2'),
      });
    };
    select.addEventListener('change', () => choose({ id: select.value, links: true, estimate: true, revealed: false }));
    // A station can also be chosen where it stands. A tap takes the nearest mark within a fingertip.
    canvas.classList.add('pickable');
    canvas.addEventListener('click', (event) => {
      if (!view) return;
      const box = canvas.getBoundingClientRect();
      const x = event.clientX - box.left;
      const y = event.clientY - box.top;
      let nearest = null;
      for (const station of figure.stations) {
        const [sx, sy] = view.project(station.lon, station.lat);
        if (sx < 0 || sx > view.w || sy < 0 || sy > view.h) continue;
        const distance = Math.hypot(sx - x, sy - y);
        if (distance <= 24 && (!nearest || distance < nearest.distance)) nearest = { id: station.id, distance };
      }
      if (!nearest || nearest.id === control.state().id) return;
      select.value = nearest.id;
      choose({ id: nearest.id, links: true, estimate: true, revealed: false });
    });
    at('reveal').addEventListener('click', () => choose({ links: true, estimate: true, revealed: !control.state().revealed }));
  }
  return renderScene;
}

function correlationFigure() {
  const { pairs, fit, radiusKm } = world.correlation;
  register(() => {
    scatter($('correlation-chart'), pairs, {
      xMax: 10000, yMin: -0.5, yMax: 1,
      yLabel: text('figures.correlation.yLabel'), xUnit: text('figures.correlation.xUnit'),
      curve: (km) => fit.c0 * Math.exp(-km / fit.lengthKm),
      marker: { x: radiusKm, label: `${text('figures.correlation.half')}: ${format(radiusKm, 'km')}` },
    });
  });
}

// ---------------------------------------------------------------- fill the map

/** The land's cells in three layers: observed, then estimated, then what stays out of reach. */
function fillFigure() {
  const figure = world.field;
  const buttons = [...document.querySelectorAll('[data-fill]')];
  const items = [...$('fill-list').children];
  const stations = figure.stations.filter((station) => station.reporting && station.baseline !== 'none');
  const layer = (status) => figure.cells.filter((cell) => cell.status === status)
    .map((cell) => ({ lonWest: cell.lonWest, latSouth: cell.latSouth, value: cell.estimateC }));
  const layers = [layer('observed'), layer('estimated'), layer('insufficient')];
  // Shown complete unless and until the figure is seen and plays its layers in.
  let stage = 3;
  let alpha = [1, 1, 1];
  let stop = () => {};
  let timer = null;

  const draw = register(() => {
    drawWorld($('fill-map'), {
      regions, stations,
      cells: layers.map((list, index) => ({ degrees: figure.cellDegrees, scale: figure.scaleC, list, alpha: alpha[index] })),
    });
    $('fill-map').setAttribute('aria-label', text(`figures.field-fill.alt${Math.max(1, stage)}`));
    $('fill-scale-low').textContent = format(-figure.scaleC, 's1');
    $('fill-scale-high').textContent = format(figure.scaleC, 's1');
    $('fill-coverage').textContent = stage === 0 ? '\u2014' : format(stage === 1 ? figure.observedCoverage : figure.coverage, 'pct');
    for (const button of buttons) pressed(button, Number(button.dataset.fill) === stage);
    items.forEach((item, index) => item.classList.toggle('on', index < stage));
  });

  const go = (next, animate) => {
    const from = alpha;
    const to = [0, 1, 2].map((index) => (index < next ? 1 : 0));
    stage = next;
    stop();
    if (animate) stop = tween(450, (t) => { alpha = from.map((value, index) => value + (to[index] - value) * t); draw(); });
    else { alpha = to; draw(); }
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      clearTimeout(timer);
      go(Number(button.dataset.fill), true);
    });
  }
  if (!reducedMotion()) {
    onFirstView($('fill-map'), () => {
      go(0, false);
      const step = (next) => {
        go(next, true);
        if (next < 3) timer = setTimeout(() => step(next + 1), 1500);
      };
      timer = setTimeout(() => step(1), 500);
    }, 0.6);
  }
}

// ---------------------------------------------------------------- the missing majority

function seaFigure() {
  register(() => drawWorld($('sea-map'), { regions, regionLabels: true }));
}

function oceanFigure() {
  const figure = world.ocean;
  const slider = $('ocean-year');
  const draw = register(() => {
    const year = Number(slider.value);
    const at = year - figure.years[0];
    drawWorld($('ocean-map'), {
      regions,
      regionLabels: true,
      lanes: world.lanes.filter((lane) => lane.open <= year),
      oceanSites: world.oceanSites.filter((site) => site.start <= year),
      stations: stationsIn(year),
    });
    const counts = {
      year, stations: figure.reporting.stations[at], ships: figure.reporting.shipWaypoints[at],
      buoys: figure.reporting.buoys[at],
    };
    $('ocean-year-label').textContent = year;
    $('ocean-year-out').textContent = year;
    $('ocean-map').setAttribute('aria-label', text('figures.ocean.alt', counts));
    render($('ocean-counts'), 'figures.ocean.counts', counts);
    $('ocean-coverage').textContent = format(figure.coverage.ocean[at], 'pct');
  });
  playable({ slider, button: $('ocean-play'), canvas: $('ocean-map'), ms: 12000, show: draw });
}

// ---------------------------------------------------------------- the record so far

/**
 * The record as it stands at the end of each chapter: the line just made beside the one it replaces.
 * These panels show estimates only. The known climate does not appear until the last chapter.
 */
function recordPanels() {
  const C = colours();
  const figure = world.reconstruction;
  const first = figure.years[0];
  const land = figure.land;
  // One value range for every anomaly panel, so a line keeps its shape from one chapter to the next.
  const every = [land.stationsUnadjusted, land.stations, land.gridded, land.spatial, figure.ocean.spatial, figure.global.spatial]
    .flatMap((each) => each.estimate).filter((value) => value !== null);
  const range = { min: Math.floor(Math.min(...every) * 2) / 2, max: Math.ceil(Math.max(...every) * 2) / 2 };
  const newcomer = { year: world.anomaly.year, label: world.stations.find((station) => station.id === world.anomaly.newcomer).name };

  const panel = (id, lines, options = {}) => {
    const canvas = $(id);
    let progress = 1;
    const draw = register(() => {
      plot(canvas, lines.map((line) => ({ ...line, reveal: line.arrives ? progress : 1 })), {
        first, ...range, unit: text('record.unit'), ...options,
        strip: options.strip ? { values: options.strip, label: text(options.stripKey ?? 'record.strip') } : undefined,
      });
      canvas.setAttribute('aria-label', text(options.alt));
    });
    const legendBox = $(`${id}-legend`);
    if (legendBox) legend(legendBox, lines.map((line) => ({ key: line.key, colour: line.colour, dashed: line.dashed })));
    // The line this chapter added draws itself in, once, when the panel is first seen.
    if (lines.some((line) => line.arrives) && !reducedMotion()) {
      onFirstView(canvas, () => tween(1100, (t) => { progress = t; draw(); }));
    }
  };

  // How much of the land a record describes, year by year: the compact form of a step whose line
  // barely moves. The lines themselves are a tap away, in the panels below.
  const cover = (id, lines, alt) => {
    const canvas = $(id);
    let progress = 1;
    const draw = register(() => {
      plot(canvas, lines.map((line) => ({
        ...line, values: line.values.map((share) => (share === null ? null : share * 100)), reveal: line.arrives ? progress : 1,
      })), { first, min: 0, max: 100, unit: text('record.coverUnit') });
      canvas.setAttribute('aria-label', text(alt));
    });
    legend($(`${id}-legend`), lines.map((line) => ({ key: line.key, colour: line.colour, dashed: line.dashed })));
    if (lines.some((line) => line.arrives) && !reducedMotion()) {
      onFirstView(canvas, () => tween(1100, (t) => { progress = t; draw(); }));
    }
  };
  cover('record-weighting-cover', [
    { key: 'record.coverOccupied', values: land.gridded.coverage, colour: C.recon, width: 2.3, arrives: true },
  ], 'record.weighting.coverAlt');
  cover('record-interpolation-cover', [
    { key: 'record.coverOccupied', values: land.gridded.coverage, colour: C.naive, dashed: true },
    { key: 'record.coverSpatial', values: land.spatial.coverage, colour: C.recon, width: 2.3, arrives: true },
  ], 'record.interpolation.coverAlt');

  panel('record-absolute', [{ values: world.absoluteMean.meanC, colour: C.naive, width: 2.2 }],
    { min: undefined, max: undefined, unit: text('record.unitAbsolute'), events: [newcomer], alt: 'record.anomaly.absoluteAlt' });
  panel('record-anomaly', [{ values: land.stationsUnadjusted.estimate, colour: C.recon, width: 2.2 }],
    { events: [newcomer], alt: 'record.anomaly.anomalyAlt' });
  panel('record-homogenization', [
    { key: 'record.unadjusted', values: land.stationsUnadjusted.estimate, colour: C.naive, dashed: true },
    { key: 'record.adjusted', values: land.stations.estimate, colour: C.recon, width: 2.3, arrives: true },
  ], { alt: 'record.homogenization.alt' });
  panel('record-weighting', [
    { key: 'record.stations', values: land.stations.estimate, colour: C.naive, dashed: true },
    { key: 'record.gridded', values: land.gridded.estimate, colour: C.recon, width: 2.3, arrives: true },
  ], { strip: land.gridded.coverage, alt: 'record.weighting.alt' });
  panel('record-interpolation', [
    { key: 'record.gridded', values: land.gridded.estimate, colour: C.naive, dashed: true },
    { key: 'record.spatial', values: land.spatial.estimate, colour: C.recon, width: 2.3, arrives: true },
  ], { strip: land.spatial.coverage, alt: 'record.interpolation.alt' });
  panel('record-ocean', [
    { key: 'record.landLine', values: land.spatial.estimate, colour: C.naive, dashed: true },
    { key: 'record.oceanLine', values: figure.ocean.spatial.estimate, colour: C.cold, width: 1.5 },
    { key: 'record.globalLine', values: figure.global.spatial.estimate, colour: C.recon, width: 2.6, arrives: true },
  ], { strip: figure.global.spatial.coverage, stripKey: 'record.stripSurface', alt: 'record.ocean.alt' });
}

// ---------------------------------------------------------------- how close did we get?

function reconstructionFigure() {
  const C = colours();
  const figure = world.reconstruction;
  const firstYear = figure.years[0];
  const lines = {
    truth: { colour: C.truth, width: 2.4, on: true, known: true, values: (domain) => figure[domain].truth },
    matched: { colour: C.truth, width: 1.4, dashed: true, on: true, known: true, values: (domain) => figure[domain].spatial.matched },
    spatial: { colour: C.recon, width: 2.5, on: true, values: (domain) => figure[domain].spatial.estimate },
    stations: { colour: C.naive, dashed: true, on: false, values: (domain) => figure[domain].stations?.estimate },
    unadjusted: { colour: '#946043', width: 1.4, on: false, values: (domain) => figure[domain].spatialUnadjusted?.estimate },
  };
  // The estimate is shown first. The known climate stays out of the chart until it is asked for, or
  // until the reader reaches the paragraphs that discuss it.
  const state = { domain: 'global', error: false, revealed: false, drawn: 1 };
  const domainButtons = [...document.querySelectorAll('[data-domain]')];
  const seriesButtons = Object.keys(lines).map((id) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.series = id;
    render(button, `figures.reconstruction.${id}`);
    button.addEventListener('click', () => {
      lines[id].on = !lines[id].on;
      if (lines[id].known && lines[id].on) state.revealed = true;
      draw();
    });
    return button;
  });
  $('final-series').replaceChildren(...seriesButtons);

  const available = (id) => Boolean(lines[id].values(state.domain));
  const minus = (values, reference) => values.map((value, i) => (value === null || reference[i] === null
    ? null : value - reference[i]));

  const draw = register(() => {
    const { domain, error } = state;
    const truth = figure[domain].truth;
    const drawn = Object.entries(lines)
      .filter(([id, line]) => available(id) && !(error && line.known))
      .map(([id, line]) => ({
        id, colour: line.colour, width: line.width, dashed: line.dashed,
        hidden: !line.on || (line.known && !state.revealed), reveal: line.known ? state.drawn : 1,
        values: error ? minus(line.values(domain), truth) : line.values(domain),
      }));
    const coverage = figure[domain].spatial.coverage;
    const step = error ? 0.1 : 0.5;
    const every = drawn.flatMap((each) => each.values).filter((value) => value !== null);
    plot($('final-chart'), [...drawn].reverse(), {
      first: firstYear,
      // Every line of this view sets the range, shown or not, so revealing one does not rescale the rest.
      min: Math.floor(Math.min(...every) / step) * step, max: Math.ceil(Math.max(...every) / step) * step,
      unit: text(error ? 'figures.reconstruction.unitError' : 'figures.reconstruction.unit'),
      strip: { values: coverage, label: text('figures.reconstruction.strip') },
    });
    $('final-chart').setAttribute('aria-label',
      text(state.revealed ? 'figures.reconstruction.altShown' : 'figures.reconstruction.altHidden',
        { domain: text(`figures.reconstruction.${domain}`).toLowerCase() }));
    render($('final-title'), `figures.reconstruction.title.${domain}`);
    render($('final-context'), error ? 'figures.reconstruction.contextError' : 'figures.reconstruction.context');
    legend($('final-legend'), drawn.filter((each) => !each.hidden)
      .map((each) => ({ key: `figures.reconstruction.${each.id}`, colour: each.colour, dashed: each.dashed })));
    for (const button of domainButtons) pressed(button, button.dataset.domain === domain);
    for (const button of seriesButtons) {
      const id = button.dataset.series;
      button.hidden = !available(id);
      button.disabled = error && Boolean(lines[id].known);
      pressed(button, lines[id].on && !button.disabled && !(lines[id].known && !state.revealed));
    }
    pressed($('final-error'), error);
    pressed($('final-reveal'), state.revealed);
    render($('final-reveal'), state.revealed ? 'figures.reconstruction.conceal' : 'figures.reconstruction.reveal');
    // The headline result is part of the reveal: it waits with the known climate, and arrives with it.
    $('final-miss').textContent = state.revealed
      ? format(figure.metrics[domain].spatial.late.againstWholeDomain.rmseC, 'a2') : '?';
    $('final-result').classList.toggle('shown', state.revealed);
    render($('final-result-text'), state.revealed ? 'reconstruction.result.text' : 'reconstruction.result.waiting');
    render($('final-coverage'), 'figures.reconstruction.coverage',
      { first: coverage[0], mid: coverage[1950 - firstYear], last: coverage[coverage.length - 1] });

    const columns = Object.keys(lines).filter((id) => available(id) && !(lines[id].known && !state.revealed));
    table($('final-table'), `${text(`figures.reconstruction.title.${domain}`)}: ${text('figures.reconstruction.context')}`,
      ['', ...columns.map((id) => text(`figures.reconstruction.${id}`)), text('figures.reconstruction.strip')],
      figure.years.map((year, i) => [year, ...columns.map((id) => format(lines[id].values(domain)[i], 's2')),
        format(coverage[i], 'pct')]));
  });

  let stop = () => {};
  const reveal = (shown) => {
    if (state.revealed === shown) return;
    state.revealed = shown;
    stop();
    if (shown) {
      lines.truth.on = true;
      stop = tween(1200, (t) => { state.drawn = t; draw(); });
    } else draw();
  };
  for (const button of domainButtons) {
    button.addEventListener('click', () => { state.domain = button.dataset.domain; draw(); });
  }
  $('final-error').addEventListener('click', () => { state.error = !state.error; if (state.error) state.revealed = true; draw(); });
  $('final-reveal').addEventListener('click', () => reveal(!state.revealed));
  // A reader who scrolls on without pressing the button is shown the answer once, when the chart they
  // have been reading reaches the top of the window and is still on screen to be watched. After that
  // the button alone decides.
  let asked = false;
  $('final-reveal').addEventListener('click', () => { asked = true; }, { capture: true });
  onReachedTop($('final-chart'), () => { if (!asked) reveal(true); });
}

/** Each land estimate against the known climate of all land: what every step did, good and bad. */
function ablationTable() {
  const metrics = world.reconstruction.metrics.land;
  const rows = ['stationsUnadjusted', 'stations', 'gridded', 'spatialUnadjusted', 'spatial'];
  const fill = () => {
    const element = $('ablation-table');
    const head = make('tr');
    head.append(make('td'), ...['rmse', 'trendLate', 'trendEarly'].map((name) => {
      const th = make('th', '', text(`figures.ablation.${name}`));
      th.scope = 'col';
      return th;
    }));
    const thead = make('thead');
    thead.append(head);
    const tbody = make('tbody');
    for (const name of rows) {
      const late = metrics[name].late.againstWholeDomain;
      const early = metrics[name].early.againstWholeDomain;
      const tr = make('tr');
      const th = make('th', '', text(`figures.ablation.${name}`));
      th.scope = 'row';
      tr.append(th, make('td', '', format(late.rmseC, 'n2')), make('td', '', format(late.trendErrorCPerCentury, 's2')),
        make('td', '', format(early.trendErrorCPerCentury, 's2')));
      tbody.append(tr);
    }
    element.replaceChildren(make('caption', '', text('figures.ablation.title')), thead, tbody);
  };
  fill();
  onCopyChange(fill);
}

/** One year's estimated field beside the field that was generated, hidden until asked for. */
function fieldFigure() {
  const figure = world.field;
  const state = { revealed: false };
  const stations = figure.stations.filter((station) => station.reporting && station.baseline !== 'none');
  const cells = (key) => ({
    degrees: figure.cellDegrees, scale: figure.scaleC,
    list: figure.cells.map((cell) => ({ lonWest: cell.lonWest, latSouth: cell.latSouth, value: cell[key] })),
  });

  const draw = register(() => {
    drawWorld($('estimate-map'), { regions, cells: cells('estimateC'), stations });
    drawWorld($('truth-map'), {
      regions, cells: cells('truthC'),
      veil: state.revealed ? null : {
        title: text('figures.hidden-field.veilTitle'), detail: text('figures.hidden-field.veilDetail'),
      },
    });
    $('truth-map').setAttribute('aria-label', text('figures.hidden-field.truth.alt', {
      state: text(state.revealed ? 'figures.hidden-field.truth.altShown' : 'figures.hidden-field.truth.altHidden'),
    }));
    $('scale-low').textContent = format(-figure.scaleC, 's1');
    $('scale-high').textContent = format(figure.scaleC, 's1');
    pressed($('truth-toggle'), state.revealed);
    render($('truth-toggle'), state.revealed ? 'figures.hidden-field.conceal' : 'figures.hidden-field.reveal');
  });
  const fieldReveal = (shown) => { state.revealed = shown; draw(); };
  let asked = false;
  $('truth-toggle').addEventListener('click', () => { asked = true; fieldReveal(!state.revealed); });
  onScrolledPast($('truth-map').closest('.plate'), () => { if (!asked) fieldReveal(true); }, 0.86);
}

// ---------------------------------------------------------------- where the reader is

/** The bar that stays at the top names the chapter in view; the menu marks it as the current place. */
function chapterBar() {
  const menu = document.querySelector('.outline-menu');
  const links = [...menu.querySelectorAll('a')];
  const sections = links.map((link) => document.getElementById(link.hash.slice(1)));
  const strap = $('chapter-strap');
  const now = $('chapter-current');
  let shown = null;
  const update = () => {
    const line = window.innerHeight * 0.4;
    let index = 0;
    sections.forEach((section, at) => { if (section.getBoundingClientRect().top <= line) index = at; });
    if (index === shown) return;
    shown = index;
    links.forEach((link, at) => {
      if (at === index) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    strap.hidden = index !== 0;
    now.hidden = index === 0;
    if (index !== 0) render(now, links[index].dataset.copy);
  };
  let waiting = false;
  window.addEventListener('scroll', () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => { waiting = false; update(); });
  }, { passive: true });
  update();

  for (const link of links) link.addEventListener('click', () => { menu.open = false; });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  document.addEventListener('click', (event) => { if (menu.open && !menu.contains(event.target)) menu.open = false; });
}

// ---------------------------------------------------------------- start

async function start() {
  await loadContent('site', 'story');
  applyCopy();

  world = await load('worldStory');
  regions = world.world.regions.map((region) => ({ ...region, label: LABEL_AT[region.name] }));
  setData('world', world);
  applyCopy();

  for (const figure of [heroFigure, weightingCompare, gridShiftFigure, correlationFigure, fillFigure, seaFigure,
    oceanFigure, recordPanels, fieldFigure, reconstructionFigure, ablationTable]) figure();
  const scenes = {
    anomaly: [ANOMALY_BEATS, anomalyScene, ANOMALY_GROUPS],
    homogenization: [HOMOGENIZATION_BEATS, homogenizationScene, HOMOGENIZATION_GROUPS],
    weighting: [WEIGHTING_BEATS, weightingScene, WEIGHTING_GROUPS],
    withheld: [WITHHELD_BEATS, withheldScene, WITHHELD_GROUPS],
  };
  for (const root of document.querySelectorAll('.scene')) scene(root, ...scenes[root.dataset.scene]);
  for (const details of document.querySelectorAll('details.more')) details.addEventListener('toggle', redrawAll);
  onCopyChange(redrawAll);
  redrawAll();
  chapterBar();
  (document.fonts?.ready ?? Promise.resolve()).then(() => {
    relayoutScenes();
    redrawAll();
  });

  // An address with an anchor was opened before the text above it had any height.
  if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();

  initEarth();
  window.SimpleTemp = { review, refresh, modelVersion: world.meta.modelVersion, configHash: world.meta.configHash };
  document.documentElement.dataset.ready = 'true';
}

start().catch((error) => {
  console.error(error);
  const note = document.createElement('p');
  note.className = 'load-error';
  note.setAttribute('role', 'alert');
  note.textContent = 'The page could not load its text or data. Reload to try again.';
  document.getElementById('story').prepend(note);
});
