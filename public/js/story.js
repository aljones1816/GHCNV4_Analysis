// The story page: fills in the copy, then draws each Simple World figure from its slice of
// public/data/world/story.json. Nothing scientific is computed here. A control only chooses which
// precomputed slice to show.

import { applyCopy, format, loadContent, onCopyChange, refresh, render, review, setData, text } from './content.js';
import { load } from './data.js';
import { colours, drawWorld, plot, redrawAll, register, scatter } from './draw.js';
import { initEarth } from './earth.js';
import { $, fillTable as table, lineLegend as legend, pressed } from './parts.js';

// Where each landmass's name sits on the map, in degrees. A name moves aside when a station is there.
const LABEL_AT = { Westland: [-118, -5], Eastland: [82, 62], Southland: [-4, -58], 'Outer Isle': [132, -72] };

let world;
let regions;

// ---------------------------------------------------------------- experiments
// Each experiment is a few steps. An element marked data-after="step" waits until the reader has
// done that step; one marked data-before="step" goes away once they have. Nothing is computed here:
// a step only decides which of the text already on the page is shown.

const done = new Set();

function stage() {
  for (const element of document.querySelectorAll('[data-after],[data-before]')) {
    const { after, before } = element.dataset;
    element.toggleAttribute('data-waiting', Boolean((after && !done.has(after)) || (before && done.has(before))));
  }
}

function discover(...steps) {
  const fresh = steps.filter((step) => !done.has(step));
  if (!fresh.length) return;
  fresh.forEach((step) => done.add(step));
  stage();
  // What has just appeared may hold figures, which had no width to draw themselves in until now.
  requestAnimationFrame(redrawAll);
}

function experiments() {
  for (const button of document.querySelectorAll('[data-skip]')) {
    // Skipping still runs the experiment: the controls named in data-do are pressed for the reader, so the
    // figure shows what the text that appears is about.
    button.addEventListener('click', () => {
      for (const selector of (button.dataset.do ?? '').split(',').filter(Boolean)) {
        const control = document.querySelector(selector);
        if (control && !control.checked && control.getAttribute('aria-pressed') !== 'true') control.click();
      }
      discover(...button.dataset.skip.split(' '));
    });
  }
  // ?show=all opens every step, for printing or for reading without the experiments.
  if (new URLSearchParams(location.search).get('show') === 'all') {
    for (const element of document.querySelectorAll('[data-after]')) done.add(element.dataset.after);
  }
  stage();
  for (const details of document.querySelectorAll('details.more')) details.addEventListener('toggle', redrawAll);
}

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
  slider.addEventListener('input', draw);
}

// ---------------------------------------------------------------- four stations, one year

function anomalyFigure() {
  const figure = world.anomaly;
  const state = { mode: 'absolute', newcomer: false };
  const bars = $('station-bars');

  const draw = register(() => {
    const absolute = state.mode === 'absolute';
    const values = figure.stations.map((station) => (absolute ? station.absoluteC : station.anomalyC));
    const largest = absolute ? Math.max(...values, 25) : Math.max(0.4, ...values.map(Math.abs)) * 1.1;
    bars.replaceChildren(...figure.stations.map((station, index) => {
      const value = values[index];
      const left = station.id === figure.newcomer && !state.newcomer;
      const row = document.createElement('div');
      row.className = left ? 'bar-row left-out' : 'bar-row';
      const name = document.createElement('span');
      name.textContent = station.name;
      const track = document.createElement('div');
      track.className = 'bar-track';
      if (!absolute) {
        const zero = document.createElement('span');
        zero.className = 'zero';
        track.append(zero);
      }
      if (!left) {
        const share = Math.min(100, (Math.abs(value) / largest) * 100);
        const fill = document.createElement('span');
        fill.className = absolute ? 'bar-fill' : value < 0 ? 'bar-fill cool' : 'bar-fill warm';
        fill.style.width = `${absolute ? share : share / 2}%`;
        fill.style.left = `${absolute ? 0 : value >= 0 ? 50 : 50 - share / 2}%`;
        track.append(fill);
      }
      const shown = document.createElement('span');
      shown.className = 'bar-val';
      shown.textContent = left ? '\u2014' : format(value, absolute ? 'c1' : 'd2');
      row.append(name, track, shown);
      return row;
    }));
    const mean = state.newcomer ? figure.withAll : figure.withoutNewcomer;
    $('station-average').textContent = absolute ? format(mean.absoluteC, 'c1') : format(mean.anomalyC, 'd2');
    pressed($('absolute-btn'), absolute);
    pressed($('anomaly-btn'), !absolute);
  });

  $('absolute-btn').addEventListener('click', () => { state.mode = 'absolute'; draw(); });
  $('anomaly-btn').addEventListener('click', () => { state.mode = 'anomaly'; draw(); discover('anomaly-1', 'anomaly-2'); });
  $('north-included').addEventListener('change', (event) => {
    state.newcomer = event.target.checked;
    draw();
    if (state.newcomer) discover('anomaly-1');
  });
}

// ---------------------------------------------------------------- the thermometer that moved

function homogenizationFigure() {
  const C = colours();
  const figure = world.homogenization;
  const firstYear = figure.years[0];
  const state = { view: 'recorded', revealed: false };
  const buttons = [...document.querySelectorAll('[data-homog]')];

  const every = [...Object.values(figure.recorded).flat(), ...figure.adjusted.HL].filter((value) => value !== null);
  const range = { min: Math.floor(Math.min(...every) * 2) / 2, max: Math.ceil(Math.max(...every) * 2) / 2 };

  const draw = register(() => {
    const move = { year: figure.documented.year, label: text('figures.homogenization.move') };
    if (state.view === 'differences') {
      const found = figure.detection;
      plot($('homog-chart'), [
        { values: figure.differences['BM-FR'].annual, colour: C.naive, dashed: true },
        { values: figure.differences['HL-FR'].annual, colour: C.truth },
        { values: figure.differences['HL-BM'].annual, colour: C.recon, width: 2.3 },
      ], {
        first: firstYear, unit: text('figures.homogenization.unitDifference'),
        events: [{ year: found.year + (found.month - 1) / 12,
          label: `${text('figures.homogenization.found')}: ${format(found.month, 'month')} ${found.year}` }],
      });
      legend($('homog-legend'), [
        { key: 'figures.homogenization.hl-bm', colour: C.recon },
        { key: 'figures.homogenization.hl-fr', colour: C.truth },
        { key: 'figures.homogenization.bm-fr', colour: C.naive, dashed: true },
      ]);
    } else {
      const hilltown = state.view === 'adjusted' ? figure.adjusted.HL : figure.recorded.HL;
      plot($('homog-chart'), [
        { values: figure.recorded.BM, colour: C.truth },
        { values: figure.recorded.FR, colour: C.naive, dashed: true },
        { values: hilltown, colour: C.recon, width: 2.3 },
      ], { first: firstYear, ...range, unit: text('figures.homogenization.unit'), events: [move] });
      legend($('homog-legend'), [
        { key: 'figures.homogenization.hl', colour: C.recon },
        { key: 'figures.homogenization.bm', colour: C.truth },
        { key: 'figures.homogenization.fr', colour: C.naive, dashed: true },
      ]);
    }
    const viewName = text(`figures.homogenization.${state.view}`).toLowerCase();
    $('homog-chart').setAttribute('aria-label', text('figures.homogenization.alt', { view: viewName }));
    for (const button of buttons) pressed(button, button.dataset.homog === state.view);
    $('homog-estimate').textContent = format(figure.detection.stepC, 'd2');
    $('homog-truth').textContent = state.revealed ? format(figure.evaluation.trueStepC, 'd2') : text('data.hidden');
    pressed($('homog-reveal'), state.revealed);
    render($('homog-reveal'), state.revealed ? 'figures.homogenization.conceal' : 'figures.homogenization.reveal');
  });

  for (const button of buttons) {
    button.addEventListener('click', () => {
      state.view = button.dataset.homog;
      draw();
      if (state.view === 'differences') discover('homog-1');
      if (state.view === 'adjusted') discover('homog-1', 'homog-2');
    });
  }
  $('homog-reveal').addEventListener('click', () => {
    state.revealed = !state.revealed;
    draw();
    discover('homog-1', 'homog-2', 'homog-3');
  });

  const fillTable = () => table($('homog-table'), text('figures.homogenization.unit'),
    ['', text('figures.homogenization.hl'), text('figures.homogenization.bm'), text('figures.homogenization.fr'),
      `${text('figures.homogenization.hl')}, ${text('figures.homogenization.adjusted').toLowerCase()}`],
    figure.years.map((year, i) => [year, format(figure.recorded.HL[i], 's2'), format(figure.recorded.BM[i], 's2'),
      format(figure.recorded.FR[i], 's2'), format(figure.adjusted.HL[i], 's2')]));
  fillTable();
  onCopyChange(fillTable);
}

// ---------------------------------------------------------------- too many thermometers

function weightingFigure() {
  const figure = world.weighting;
  const { patterns } = figure;
  const state = { mode: 'station', pattern: patterns.canonical, shaded: false };
  const occupiedCells = new Set(figure.grid.cells.map((cell) => `${cell.lonWest},${cell.latSouth}`));
  const occupied = (lon, lat) => occupiedCells.has(`${lon},${lat}`);
  const stations = figure.stations.filter((station) => station.reporting)
    .map((station) => ({ ...station, kind: station.baseline === 'none' ? 'ring' : 'dot' }));

  const holder = $('weight-patterns');
  const patternButtons = patterns.order.map((id) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.pattern = id;
    render(button, `figures.weighting.pattern.${id}`);
    button.addEventListener('click', () => {
      state.pattern = id;
      state.shaded = true;
      draw();
      fillCompare();
      discover('weight-1', 'weight-2');
    });
    return button;
  });
  holder.replaceChildren(...patternButtons);

  const draw = register(() => {
    const area = state.mode === 'area';
    const pattern = patterns.byId[state.pattern];
    const grid = { degrees: figure.gridDegrees };
    drawWorld($('weight-map'), {
      regions,
      stations,
      regionLabels: !state.shaded,
      ...(state.shaded ? {
        cells: { degrees: pattern.builtIn.cellDegrees, scale: patterns.scaleC,
          list: pattern.builtIn.cells.map((cell) => ({ ...cell, value: cell.changeC })) },
      } : {}),
      ...(area ? (state.shaded ? { occupancy: { ...grid, occupied } } : { shading: { ...grid, occupied } })
        : { gridLines: grid }),
    });
    $('weight-map').setAttribute('aria-label', state.shaded
      ? text('figures.weighting.altPattern', { name: text(`figures.weighting.pattern.${state.pattern}`),
        least: format(pattern.builtIn.leastC, 'c1'), most: format(pattern.builtIn.mostC, 'c1') })
      : text('figures.weighting.alt'));
    $('weight-station').textContent = format(pattern.stationMeanC, 'd2');
    $('weight-area').textContent = format(pattern.areaWeightedC, 'd2');
    $('weight-gap').textContent = format(pattern.gapC, 'a2');
    $('weight-coverage').textContent = format(pattern.coverage, 'pct');
    $('weight-station-line').classList.toggle('current', !area);
    $('weight-area-line').classList.toggle('current', area);
    $('weight-legend-cell').hidden = !area;
    $('weight-legend-pattern').hidden = !state.shaded;
    $('weight-scale-low').textContent = format(0, 'n0');
    $('weight-scale-high').textContent = format(patterns.scaleC, 'n1');
    pressed($('station-weight'), !area);
    pressed($('area-weight'), area);
    for (const button of patternButtons) pressed(button, button.dataset.pattern === state.pattern);
  });
  $('station-weight').addEventListener('click', () => { state.mode = 'station'; draw(); });
  $('area-weight').addEventListener('click', () => { state.mode = 'area'; draw(); discover('weight-1'); });

  // The three patterns side by side: what each average said in the example year, and over the long run.
  const fillCompare = () => {
    const columns = patterns.order.map((id) => patterns.byId[id]);
    const element = $('weight-compare');
    const cell = (tag, value, className) => {
      const node = document.createElement(tag);
      node.textContent = value;
      if (className) node.className = className;
      return node;
    };
    const row = (label, values, className) => {
      const tr = document.createElement('tr');
      if (className) tr.className = className;
      const th = cell('th', label);
      th.scope = 'row';
      tr.append(th, ...values.map((value, index) => cell('td', value,
        columns[index].id === state.pattern ? 'chosen' : '')));
      return tr;
    };
    const group = (label) => {
      const tr = document.createElement('tr');
      tr.className = 'group';
      const th = cell('th', label);
      th.colSpan = columns.length + 1;
      th.scope = 'colgroup';
      tr.append(th);
      return tr;
    };
    const caption = cell('caption', text('figures.weighting.compare.caption'));
    const headRow = document.createElement('tr');
    headRow.append(cell('td', ''), ...columns.map((column) => {
      const th = cell('th', text(`figures.weighting.pattern.${column.id}`), column.id === state.pattern ? 'chosen' : '');
      th.scope = 'col';
      return th;
    }));
    const thead = document.createElement('thead');
    thead.append(headRow);
    const tbody = document.createElement('tbody');
    tbody.append(
      group(text('figures.weighting.compare.year')),
      row(text('figures.weighting.compare.station'), columns.map((column) => format(column.stationMeanC, 'd2'))),
      row(text('figures.weighting.compare.area'), columns.map((column) => format(column.areaWeightedC, 'd2'))),
      group(text('figures.weighting.compare.since')),
      row(text('figures.weighting.compare.known'), columns.map((column) => format(column.since1950.knownCPerCentury, 'd2')), 'known'),
      row(text('figures.weighting.compare.station'), columns.map((column) => format(column.since1950.stationMeanCPerCentury, 'd2'))),
      row(text('figures.weighting.compare.area'), columns.map((column) => format(column.since1950.areaWeightedCPerCentury, 'd2'))),
    );
    element.replaceChildren(caption, thead, tbody);
  };

  const names = Object.fromEntries(world.stations.map((station) => [station.id, station.name]));
  const size = figure.gridDegrees;
  const fillTable = () => table($('weight-table'), text('figures.weighting.areaLabel'),
    ['Cell', 'Stations', 'Mean anomaly (\u00b0C)', 'Land area (million km\u00b2)'],
    figure.grid.cells.map((cell) => [
      `${format(cell.latSouth, 'lat')} to ${format(cell.latSouth + size, 'lat')}, ${cell.lonWest}\u00b0 to ${cell.lonWest + size}\u00b0`,
      cell.stations.map((id) => names[id]).join(', '),
      format(cell.meanC, 's2'),
      (cell.landAreaKm2 / 1e6).toFixed(2),
    ]));
  const fill = () => { fillTable(); fillCompare(); };
  fill();
  onCopyChange(fill);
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
  slider.addEventListener('input', () => { draw(); discover('grid-1'); });
}

// ---------------------------------------------------------------- correlation and the withheld station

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

function withheldFigure() {
  const figure = world.withheld;
  const select = $('withheld-select');
  const byId = Object.fromEntries(figure.stations.map((station) => [station.id, station]));
  const state = { id: 'HL', revealed: false };
  const zoom = world.gridShift.window;

  const fillSelect = () => {
    const group = (key, members) => {
      const element = document.createElement('optgroup');
      element.label = text(key);
      element.append(...members.map((station) => {
        const option = document.createElement('option');
        option.value = station.id;
        option.textContent = station.name;
        option.selected = station.id === state.id;
        return option;
      }));
      return element;
    };
    select.replaceChildren(
      group('figures.withheld.groupEast', figure.stations.filter((station) => station.region === 'east')),
      group('figures.withheld.groupElsewhere', figure.stations.filter((station) => station.region !== 'east')),
    );
  };

  const draw = register(() => {
    const target = byId[state.id];
    const used = new Set(target.status === 'estimated' ? target.neighbours.map((each) => each.id) : []);
    drawWorld($('withheld-map'), {
      regions,
      window: target.region === 'east' ? zoom : undefined,
      links: [...used].map((id) => [target.lon, target.lat, byId[id].lon, byId[id].lat]),
      stations: figure.stations.filter((station) => station.id !== target.id).map((station) => ({
        ...station, kind: used.has(station.id) ? 'used' : station.baseline === 'none' ? 'ring' : 'dot',
      })).concat([{ ...target, kind: 'hidden', labelled: true }]),
    });
    const estimated = target.status === 'estimated';
    $('withheld-map').setAttribute('aria-label', estimated
      ? text('figures.withheld.alt', { name: target.name, count: used.size })
      : text('figures.withheld.altNone', { name: target.name }));

    render($('withheld-est-label'), estimated ? 'figures.withheld.estimate' : 'figures.withheld.estimateNone',
      { count: used.size });
    $('withheld-est').textContent = estimated ? format(target.estimateC, 'd2') : text('data.noEstimate');
    const why = $('withheld-why');
    const noBaseline = target.recordedC === null;
    why.hidden = estimated && !(state.revealed && noBaseline);
    if (!estimated) {
      render(why, target.status === 'too-few-neighbours' ? 'figures.withheld.tooFew' : 'figures.withheld.incomplete',
        { found: target.neighboursInRadius, needed: figure.minNeighbours, radius: target.radiusKm });
    } else if (noBaseline) {
      render(why, 'figures.withheld.noBaseline', { name: target.name });
    }
    $('withheld-obs').textContent = !state.revealed ? text('data.hidden')
      : noBaseline ? text('data.noValue') : format(target.recordedC, 'd2');
    $('withheld-diff-line').hidden = !(state.revealed && target.errorC !== null);
    $('withheld-diff').textContent = format(target.errorC, 'd2');
    $('withheld-local-line').hidden = !state.revealed;
    $('withheld-local').textContent = format(target.evaluation.trueLocalC, 'd2');
    pressed($('reveal-observation'), state.revealed);
    render($('reveal-observation'), state.revealed ? 'figures.withheld.conceal' : 'figures.withheld.reveal');

    table($('withheld-table'), `${target.name}: ${text('figures.withheld.estimateNone').toLowerCase()}`,
      ['Neighbour', 'Distance (km)', 'Anomaly (\u00b0C)', 'Weight'],
      estimated ? target.neighbours.map((each) => [byId[each.id].name, format(each.distanceKm, 'int'),
        format(each.anomalyC, 's2'), each.weight.toFixed(2)]) : [[text('data.noEstimate'), '', '', '']]);
  });

  fillSelect();
  onCopyChange(fillSelect);
  select.addEventListener('change', () => { state.id = select.value; state.revealed = false; draw(); });
  $('reveal-observation').addEventListener('click', () => { state.revealed = !state.revealed; draw(); discover('withheld-1'); });
}

// ---------------------------------------------------------------- estimated and hidden fields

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
    render($('field-summary'), 'figures.hidden-field.summary');
  });
  $('truth-toggle').addEventListener('click', () => { state.revealed = !state.revealed; draw(); discover('field-1'); });
}

// ---------------------------------------------------------------- the missing majority

function oceanFigure() {
  const figure = world.ocean;
  const holder = $('ocean-years');
  const state = { year: figure.snapshotYears[0] };
  const buttons = figure.snapshotYears.map((year) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = year;
    button.addEventListener('click', () => { state.year = year; draw(); discover('ocean-1'); });
    return button;
  });
  holder.replaceChildren(...buttons);

  const draw = register(() => {
    const { year } = state;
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
    $('ocean-map').setAttribute('aria-label', text('figures.ocean.alt', counts));
    render($('ocean-counts'), 'figures.ocean.counts', counts);
    $('ocean-coverage').textContent = format(figure.coverage.ocean[at], 'pct');
    buttons.forEach((button, index) => pressed(button, figure.snapshotYears[index] === year));
  });
}

// ---------------------------------------------------------------- the sea, before it is measured

function seaFigure() {
  register(() => drawWorld($('sea-map'), { regions, regionLabels: true }));
}

// ---------------------------------------------------------------- how close did we get?

function reconstructionFigure() {
  const C = colours();
  const figure = world.reconstruction;
  const firstYear = figure.years[0];
  const lines = {
    truth: { colour: C.truth, width: 2.4, on: done.has('recon-1'), values: (domain) => figure[domain].truth },
    matched: { colour: C.truth, width: 1.4, dashed: true, on: false, values: (domain) => figure[domain].spatial.matched },
    spatial: { colour: C.recon, width: 2.5, on: true, values: (domain) => figure[domain].spatial.estimate },
    stations: { colour: C.naive, dashed: true, on: true, values: (domain) => figure[domain].stations?.estimate },
    unadjusted: { colour: '#946043', width: 1.4, on: false, values: (domain) => figure[domain].spatialUnadjusted?.estimate },
  };
  const state = { domain: 'land', error: false };
  const domainButtons = [...document.querySelectorAll('[data-domain]')];
  const seriesHolder = $('final-series');
  const seriesButtons = Object.keys(lines).map((id) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.series = id;
    render(button, `figures.reconstruction.${id}`);
    button.addEventListener('click', () => {
      lines[id].on = !lines[id].on;
      draw();
      if ((id === 'truth' || id === 'matched') && lines[id].on) discover('recon-1');
    });
    return button;
  });
  seriesHolder.replaceChildren(...seriesButtons);

  const available = (id) => Boolean(lines[id].values(state.domain));
  const minus = (values, reference) => values.map((value, i) => (value === null || reference[i] === null
    ? null : value - reference[i]));

  const draw = register(() => {
    const { domain, error } = state;
    const truth = figure[domain].truth;
    const drawn = Object.entries(lines)
      .filter(([id]) => available(id) && !(error && (id === 'truth' || id === 'matched')))
      .map(([id, line]) => ({
        id, colour: line.colour, width: line.width, dashed: line.dashed, hidden: !line.on,
        values: error ? minus(line.values(domain), truth) : line.values(domain),
      }));
    // The range covers every line of this view, shown or not, so toggling one does not rescale the rest.
    const every = drawn.flatMap((each) => each.values).filter((value) => value !== null);
    const step = error ? 0.1 : 0.5;
    plot($('final-chart'), [...drawn].reverse(), {
      first: firstYear,
      min: Math.floor(Math.min(...every) / step) * step, max: Math.ceil(Math.max(...every) / step) * step,
      unit: text(error ? 'figures.reconstruction.unitError' : 'figures.reconstruction.unit'),
    });
    $('final-chart').setAttribute('aria-label',
      text('figures.reconstruction.alt', { domain: text(`figures.reconstruction.${domain}`).toLowerCase() }));
    render($('final-title'), `figures.reconstruction.title.${domain}`);
    render($('final-context'), error ? 'figures.reconstruction.contextError' : 'figures.reconstruction.context');
    legend($('final-legend'), drawn.filter((each) => !each.hidden)
      .map((each) => ({ key: `figures.reconstruction.${each.id}`, colour: each.colour, dashed: each.dashed })));
    for (const button of domainButtons) pressed(button, button.dataset.domain === domain);
    for (const button of seriesButtons) {
      const id = button.dataset.series;
      button.hidden = !available(id);
      button.disabled = error && (id === 'truth' || id === 'matched');
      pressed(button, lines[id].on && !button.disabled);
    }
    pressed($('final-error'), error);
    const coverage = figure[domain].spatial.coverage;
    render($('final-coverage'), 'figures.reconstruction.coverage',
      { first: coverage[0], mid: coverage[1950 - firstYear], last: coverage[coverage.length - 1] });

    const columns = Object.keys(lines).filter(available);
    table($('final-table'), `${text(`figures.reconstruction.title.${domain}`)}: ${text('figures.reconstruction.context')}`,
      ['', ...columns.map((id) => text(`figures.reconstruction.${id}`)), 'Area covered'],
      figure.years.map((year, i) => [year, ...columns.map((id) => format(lines[id].values(domain)[i], 's2')),
        format(coverage[i], 'pct')]));
  });

  for (const button of domainButtons) {
    button.addEventListener('click', () => { state.domain = button.dataset.domain; draw(); });
  }
  $('final-error').addEventListener('click', () => { state.error = !state.error; draw(); });
  $('final-reveal').addEventListener('click', () => { lines.truth.on = true; draw(); discover('recon-1'); });
}

// ---------------------------------------------------------------- start

function closeOutlineOnChoice() {
  const menu = document.querySelector('.outline-menu');
  for (const link of menu.querySelectorAll('a')) link.addEventListener('click', () => { menu.open = false; });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
}

async function start() {
  await loadContent('site', 'story');
  applyCopy();
  closeOutlineOnChoice();

  world = await load('worldStory');
  regions = world.world.regions.map((region) => ({ ...region, label: LABEL_AT[region.name] }));
  setData('world', world);
  applyCopy();

  experiments();
  for (const figure of [heroFigure, anomalyFigure, homogenizationFigure, weightingFigure, gridShiftFigure,
    correlationFigure, withheldFigure, fieldFigure, seaFigure, oceanFigure, reconstructionFigure]) figure();
  onCopyChange(redrawAll);
  redrawAll();
  (document.fonts?.ready ?? Promise.resolve()).then(redrawAll);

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
