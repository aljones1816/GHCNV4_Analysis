// The Explorer: the same records as the story, laid out for inspection instead of narration.
// Two datasets share one page. Simple World reads the model's explorer file; Earth reads the files the
// reconstruction publishes. Values are looked up, averaged over complete years and fitted with the
// site's tested helpers (stats.js); nothing is simulated or estimated here.

import { applyCopy, format, loadContent, onCopyChange, refresh, render, review, text } from './content.js';
import { load } from './data.js';
import { colours, diverging, drawEarth, drawWorld, plot, redrawAll, register } from './draw.js';
import { $, fillSelect, fillTable, lineLegend, pressed } from './parts.js';
import { changeAlong, linearTrend, periodMeans, rebaselineMonthly } from '../stats.js';
import { parseRow } from '../gridmath.js';

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const WORLD_LAYERS = ['network', 'estimate', 'truth', 'error'];
const WORLD_DOMAINS = ['land', 'ocean', 'global'];
const EARTH_SURFACES = ['combined', 'land', 'ocean'];
const EARTH_SCALE_C = 3;

const params = new URLSearchParams(location.search);
const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const yearParam = () => (/^\d{4}$/.test(params.get('year') ?? '') ? Number(params.get('year')) : null);

const state = {
  dataset: oneOf(params.get('dataset'), ['world', 'earth'], 'world'),
  world: {
    year: 1995,
    domain: oneOf(params.get('domain'), WORLD_DOMAINS, 'land'),
    layer: oneOf(params.get('layer'), WORLD_LAYERS, 'network'),
    scenario: params.get('scenario'),
    lines: { truth: true, spatial: true, stations: true, gridded: false, unadjusted: false },
  },
  earth: {
    year: null,
    surface: oneOf(params.get('surface'), EARTH_SURFACES, 'combined'),
    region: params.get('region'),
    treatment: oneOf(params.get('treatment'), ['adjusted', 'raw'], 'adjusted'),
    from: null,
    lines: { adjusted: true, raw: true, recon: false, giss: true, crutem: true },
  },
};

const views = {};

function remember() {
  const next = new URLSearchParams();
  next.set('dataset', state.dataset);
  if (state.dataset === 'world') {
    const { year, domain, layer, scenario } = state.world;
    Object.entries({ year, domain, layer, scenario }).forEach(([key, value]) => value && next.set(key, value));
  } else {
    const { year, surface, region, treatment } = state.earth;
    Object.entries({ year, surface, region, treatment }).forEach(([key, value]) => value && next.set(key, value));
  }
  history.replaceState(null, '', `${location.pathname}?${next}`);
}

function legendMarks(container, items) {
  container.className = 'legend';
  container.replaceChildren(...items.map((item) => {
    const entry = document.createElement('span');
    if (item.scale !== undefined) {
      const ramp = document.createElement('span');
      ramp.className = 'scale-ramp';
      ramp.setAttribute('aria-hidden', 'true');
      const low = document.createElement('span');
      low.textContent = format(-item.scale, 's1');
      const high = document.createElement('span');
      high.textContent = format(item.scale, 's1');
      const name = document.createElement('span');
      render(name, item.key);
      entry.className = 'scale-entry';
      entry.append(name, low, ramp, high);
      return entry;
    }
    const mark = document.createElement('i');
    mark.className = item.mark;
    const name = document.createElement('span');
    render(name, item.key);
    entry.append(mark, name);
    return entry;
  }));
}

function seriesButtons(lines, ids, key, draw) {
  const buttons = ids.map((id) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.series = id;
    button.addEventListener('click', () => { lines[id] = !lines[id]; draw(); });
    return button;
  });
  $('series-buttons').replaceChildren(...buttons);
  return (available) => buttons.forEach((button) => {
    const id = button.dataset.series;
    button.hidden = !available.includes(id);
    if (button.hidden) return;
    render(button, key(id));
    pressed(button, lines[id]);
  });
}

const longitude = (value) => `${Math.abs(value).toFixed(0)}\u00b0 ${value < 0 ? 'W' : 'E'}`;

// ---------------------------------------------------------------- Simple World

function worldView(E) {
  const C = colours();
  const S = state.world;
  const [firstYear, lastYear] = E.years;
  const regions = E.world.regions;
  const canonical = E.scenarios.find((scenario) => scenario.id === E.meta.scenario);
  if (!E.scenarios.some((scenario) => scenario.id === S.scenario)) S.scenario = canonical.id;
  S.year = Math.min(lastYear, Math.max(firstYear, yearParam() ?? S.year));

  const memo = new Map();
  const numbers = (packed) => {
    if (!memo.has(packed)) memo.set(packed, parseRow(packed));
    return memo.get(packed);
  };
  const style = {
    truth: { colour: C.truth, width: 2.4 },
    spatial: { colour: C.recon, width: 2.5 },
    gridded: { colour: '#946043', width: 1.5 },
    stations: { colour: C.naive, dashed: true },
    unadjusted: { colour: '#946043', width: 1.4, dashed: true },
  };
  const valuesOf = {
    truth: (series) => series.truth,
    spatial: (series) => series.spatial.estimate,
    gridded: (series) => series.gridded?.estimate,
    stations: (series) => series.stations?.estimate,
    unadjusted: (series) => series.spatialUnadjusted?.estimate,
  };

  $('world-year').min = firstYear;
  $('world-year').max = lastYear;
  $('world-year').value = S.year;
  $('world-domain').value = S.domain;
  $('world-layer').value = S.layer;
  fillSelect($('world-scenario'), E.scenarios.map((scenario) => [scenario.id, scenario.name]), S.scenario);
  let syncButtons = null;

  const placeOf = (station, year) => {
    let current = station.positions[0];
    for (const position of station.positions) if (position.fromYear <= year) current = position;
    return current;
  };
  const cellLayer = (group, over, at) => {
    const estimate = numbers(group.estimateC[at]);
    const truth = numbers(group.truth.anomalyC[at]);
    const status = group.status[at];
    return {
      degrees: E.grid.degrees, over, scale: S.layer === 'error' ? 0.5 : 1.5,
      list: group.cells.map((cell, k) => ({
        lonWest: E.grid.lonWest[cell], latSouth: E.grid.latSouth[cell],
        value: S.layer === 'truth' ? truth[k]
          : status[k] === '0' ? null
            : S.layer === 'estimate' ? estimate[k] : estimate[k] - truth[k],
      })),
    };
  };

  function rows(group, places, year) {
    const at = year - firstYear;
    return places.map((place) => {
      const index = group.ids.indexOf(place.id);
      const months = parseInt(group.monthsReported[index][at], 16);
      if (!months) return null;
      const where = place.positions ? placeOf(place, year) : place;
      return [
        place.name, `${format(where.lat, 'lat')}, ${longitude(where.lon)}`, String(months),
        format(numbers(group.recordedMeanC[index])[at], 'n2'), format(numbers(group.anomalyC[index])[at], 's2'),
        format(numbers(group.adjustmentC[index])[at], 's2'), format(numbers(group.truth.anomalyC[index])[at], 's2'),
      ];
    }).filter(Boolean);
  }

  function draw() {
    const { year, domain, layer } = S;
    const at = year - firstYear;
    const withLand = domain !== 'ocean';
    const withOcean = domain !== 'land';
    const stations = E.stations.filter((station) => station.start <= year
      && parseInt(E.landStations.monthsReported[E.landStations.ids.indexOf(station.id)][at], 16) > 0)
      .map((station) => ({ ...station, ...placeOf(station, year), id: station.id, kind: station.baseline === 'none' ? 'ring' : 'dot' }));
    const sites = E.oceanSites.filter((site) => site.start <= year
      && parseInt(E.oceanSitesYears.monthsReported[E.oceanSitesYears.ids.indexOf(site.id)][at], 16) > 0);

    // The map.
    const marks = layer === 'network' || layer === 'estimate';
    drawWorld($('explorer-map'), {
      regions,
      cells: layer === 'network' ? null : [
        ...(withOcean ? [cellLayer(E.oceanCells, 'ocean', at)] : []),
        ...(withLand ? [cellLayer(E.landCells, 'land', at)] : []),
      ],
      lanes: marks && withOcean && layer === 'network' ? E.lanes.filter((lane) => lane.open <= year) : [],
      oceanSites: marks && withOcean ? sites : [],
      stations: marks && withLand ? stations : [],
    });
    const domainName = text(`explore.world.domain.${domain}`);
    const layerName = text(`explore.world.layer.${layer}`);
    render($('map-title'), `explore.world.map.title.${layer}`);
    $('map-year').textContent = `${domainName} \u00b7 ${year}`;
    $('explorer-map').setAttribute('aria-label', text('explore.world.map.alt', {
      year, layer: layerName.toLowerCase(), domain: domainName.toLowerCase(), stations: stations.length, sites: sites.length,
    }));
    legendMarks($('map-legend'), layer === 'network' ? [
      ...(withLand ? [{ mark: 'dot', key: 'explore.world.legend.station' }, { mark: 'dot dot-ring', key: 'explore.world.legend.ring' }] : []),
      ...(withOcean ? [{ mark: 'diamond', key: 'explore.world.legend.ship' }, { mark: 'diamond diamond-buoy', key: 'explore.world.legend.buoy' }] : []),
    ] : [
      { scale: layer === 'error' ? 0.5 : 1.5, key: 'explore.world.legend.scale' },
      ...(layer === 'truth' ? [] : [{ mark: 'chip hatched', key: 'explore.world.legend.hatch' }]),
    ]);
    render($('map-metric-label'), 'explore.world.covered');
    $('map-metric').textContent = format(canonical.series[domain].spatial.coverage[at], 'pct');
    render($('map-caption'), 'explore.world.map.caption');

    // The record.
    const scenario = E.scenarios.find((each) => each.id === S.scenario);
    const series = scenario.series[domain];
    const available = Object.keys(valuesOf).filter((id) => valuesOf[id](series));
    const drawn = available.map((id) => ({ id, ...style[id], values: valuesOf[id](series), hidden: !S.lines[id] }));
    const every = drawn.flatMap((line) => line.values).filter((value) => value !== null);
    plot($('explorer-series'), [...drawn].reverse(), {
      first: firstYear, unit: text('explore.world.series.unit'),
      min: Math.floor(Math.min(...every) * 2) / 2, max: Math.ceil(Math.max(...every) * 2) / 2,
      events: [{ year, label: String(year) }],
    });
    $('explorer-series').setAttribute('aria-label',
      text('explore.world.series.alt', { domain: domainName.toLowerCase(), scenario: scenario.name }));
    render($('series-title'), 'explore.world.series.title');
    render($('series-context'), 'explore.world.series.context');
    lineLegend($('series-legend'), drawn.filter((line) => !line.hidden)
      .map((line) => ({ key: `explore.world.series.${line.id}`, colour: line.colour, dashed: line.dashed })));
    syncButtons(available);
    $('trend-controls').hidden = true;
    const estimate = series.spatial.estimate[at];
    render($('series-metric-label'), 'explore.world.series.difference', { year });
    $('series-metric').textContent = format(estimate === null ? null : estimate - series.truth[at], 'd2');
    render($('series-caption'), 'explore.world.series.caption', { description: scenario.description.replaceAll('deg C', '\u00b0C') });

    // The table.
    const landRows = withLand ? rows(E.landStations, E.stations, year) : [];
    const oceanRows = withOcean ? rows(E.oceanSitesYears, E.oceanSites, year) : [];
    const all = [...landRows, ...oceanRows];
    render($('table-title'), domain === 'land' ? 'explore.world.table.land'
      : domain === 'ocean' ? 'explore.world.table.ocean' : 'explore.world.table.both');
    render($('table-context'), 'explore.world.table.context', { year });
    fillTable($('explorer-table'), '', [
      text(domain === 'ocean' ? 'explore.world.col.site' : 'explore.world.col.station'),
      ...['coordinates', 'months', 'recorded', 'anomaly', 'adjustment', 'truth'].map((id) => text(`explore.world.col.${id}`)),
    ], all.length ? all : [[text('explore.world.table.none'), '', '', '', '', '', '']]);
    render($('table-caption'), 'explore.world.table.caption');
    $('world-year-out').textContent = year;
  }

  syncButtons = seriesButtons(S.lines, Object.keys(valuesOf), (id) => `explore.world.series.${id}`, () => views.redraw());
  $('world-year').addEventListener('input', (event) => { S.year = Number(event.target.value); views.redraw(); });
  $('world-domain').addEventListener('change', (event) => { S.domain = event.target.value; views.redraw(); });
  $('world-layer').addEventListener('change', (event) => { S.layer = event.target.value; views.redraw(); });
  $('world-scenario').addEventListener('change', (event) => { S.scenario = event.target.value; views.redraw(); });
  return { draw, rebuild: () => { syncButtons = seriesButtons(S.lines, Object.keys(valuesOf), (id) => `explore.world.series.${id}`, () => views.redraw()); } };
}

// ---------------------------------------------------------------- Earth

function earthView(T, outline, lab) {
  const C = colours();
  const S = state.earth;
  const firstYear = T.first_year;
  const lastYear = T.last_complete_year;
  const count = lastYear - firstYear + 1;
  const years = Array.from({ length: count }, (_, i) => firstYear + i);
  const regionsOf = (surface) => T.regions.filter((region) => region.surface === surface);
  const gridFile = { combined: 'earthGridCombined', land: 'earthGridLand', ocean: 'earthGridOcean' };
  const grids = {};
  const style = {
    adjusted: { colour: C.recon, width: 2.6 },
    raw: { colour: '#946043', width: 1.8, dashed: true },
    recon: { colour: '#5b7f9c', width: 1.6 },
    giss: { colour: C.truth, width: 1.6 },
    crutem: { colour: C.naive, width: 1.8, dashed: true },
  };
  const order = Object.keys(style);
  const nameKey = (id) => (id === 'crutem' || id === 'recon'
    ? `explore.earth.series.${id}.${S.surface === 'ocean' && id === 'crutem' ? 'land' : S.surface}`
    : `explore.earth.series.${id}`);

  const memo = new Map();
  const annual = (region, id) => {
    const key = `${region}.${id}`;
    if (!memo.has(key)) {
      const monthly = T.monthly[region][id];
      // NASA publishes GISTEMP against 1951-1980; move it to this site's baseline, month by month.
      memo.set(key, periodMeans(id === 'giss' ? rebaselineMonthly(monthly, firstYear, T.station_baseline) : monthly,
        count, ALL_MONTHS));
    }
    return memo.get(key);
  };

  S.year = Math.min(lastYear, Math.max(firstYear, yearParam() ?? lastYear));
  if (!regionsOf(S.surface).some((region) => region.id === S.region)) S.region = regionsOf(S.surface)[0].id;
  const starts = [firstYear, 1950, 1975, 2000].filter((year) => year < lastYear - 10);
  S.from = starts[0];
  $('earth-year').min = firstYear;
  $('earth-year').max = lastYear;
  $('earth-year').value = S.year;
  $('earth-surface').value = S.surface;
  $('earth-treatment').value = S.treatment;
  const fillRegions = () => fillSelect($('earth-region'), regionsOf(S.surface).map((region) => [region.id, region.name]), S.region);
  fillRegions();
  fillSelect($('trend-from'), starts.map((year) => [year, String(year)]), S.from);
  let syncButtons = null;

  function draw() {
    const { year, surface, treatment } = S;
    const at = year - firstYear;
    const region = T.regions.find((each) => each.id === S.region);
    const surfaceName = text(`explore.earth.surface.${surface}`);
    const treatmentName = text(`explore.earth.treatment.${treatment}`);

    // The map. Each surface has its own grid file, fetched the first time it is asked for.
    const grid = grids[surface];
    if (grid === undefined) {
      grids[surface] = null;
      load(gridFile[surface]).then((file) => { grids[surface] = file; views.redraw(); })
        .catch((error) => { console.error(error); delete grids[surface]; render($('explore-status'), 'status.failed'); $('explore-status').hidden = false; });
    }
    const squares = [];
    if (grid) {
      const row = parseRow(grid[treatment][at]);
      const half = grid.box_size / 2;
      for (let i = 0; i < row.length; i++) {
        if (row[i] === null) continue;
        squares.push({ lon: grid.lon[i] - half, lat: grid.lat[i] - half, size: grid.box_size, colour: diverging(row[i], EARTH_SCALE_C) });
      }
    }
    drawEarth($('explorer-map'), outline.path, squares, {
      latSouth: -90, latNorth: 90, background: '#e9eeea', land: grid ? '#dfe1d6' : '#ecebd6',
    });
    const coverage = T.coverage[S.region].percent[at];
    render($('map-title'), 'explore.earth.map.title');
    $('map-year').textContent = `${treatmentName} \u00b7 ${year}`;
    $('explorer-map').setAttribute('aria-label', text('explore.earth.map.alt', {
      treatment: treatment === 'raw' ? 'unadjusted' : 'adjusted', year, surface: surfaceName.toLowerCase(),
      coverage: format(coverage, 'pct100'), region: region.name,
    }));
    legendMarks($('map-legend'), [
      { scale: EARTH_SCALE_C, key: 'explore.earth.legend.scale' },
      { mark: 'chip chip-blank', key: 'explore.earth.legend.blank' },
    ]);
    render($('map-metric-label'), 'explore.earth.coverage');
    $('map-metric').textContent = format(coverage, 'pct100');
    render($('map-caption'), 'explore.earth.map.caption', { scale: EARTH_SCALE_C });

    // The record.
    const available = order.filter((id) => T.monthly[S.region][id]);
    const drawn = available.map((id) => ({ id, ...style[id], values: annual(S.region, id), hidden: !S.lines[id] }));
    const every = drawn.flatMap((line) => line.values).filter((value) => value !== null);
    plot($('explorer-series'), [...drawn].reverse(), {
      first: firstYear, unit: text('explore.earth.series.unit'), background: C.paper,
      min: Math.floor(Math.min(...every) * 2) / 2, max: Math.ceil(Math.max(...every) * 2) / 2,
      events: [{ year, label: String(year) }],
    });
    $('explorer-series').setAttribute('aria-label',
      text('explore.earth.series.alt', { region: region.name, first: firstYear, last: lastYear }));
    $('series-title').textContent = region.name;
    render($('series-context'), 'explore.earth.series.context');
    lineLegend($('series-legend'), drawn.filter((line) => !line.hidden)
      .map((line) => ({ key: nameKey(line.id), colour: line.colour, dashed: line.dashed })));
    syncButtons(available);
    $('trend-controls').hidden = false;
    const from = S.from - firstYear;
    const fit = linearTrend(years.slice(from), annual(S.region, 'adjusted').slice(from));
    render($('series-metric-label'), 'explore.earth.trend', { from: S.from, to: lastYear });
    $('series-metric').textContent = fit ? format(changeAlong(fit), 'd2') : text('data.noValue');
    render($('series-caption'), 'explore.earth.series.caption', { first: firstYear, last: lastYear });

    // The table.
    render($('table-title'), 'explore.earth.table.title');
    render($('table-context'), 'explore.earth.table.context');
    fillTable($('explorer-table'), region.name,
      [text('explore.earth.col.year'), ...available.map((id) => text(nameKey(id))), text('explore.earth.col.coverage')],
      years.map((each, i) => [each, ...available.map((id) => format(annual(S.region, id)[i], 's2')),
        format(T.coverage[S.region].percent[i], 'pct100')]).reverse());
    render($('table-caption'), 'explore.earth.series.caption', { first: firstYear, last: lastYear });
    $('earth-year-out').textContent = year;
  }

  // Sensitivity: the land record averaged four ways, and each record against six reference periods.
  const labFirst = lab.first_year;
  const weightingStyle = {
    stations: { colour: C.naive, dashed: true }, boxes: { colour: '#946043', dashed: true },
    area: { colour: C.truth, width: 1.6 }, hemispheres: { colour: C.recon, width: 2.4 },
  };
  let baselineSurface = 'land';
  function drawSensitivity() {
    const methods = Object.keys(weightingStyle).map((id) => ({ id, ...weightingStyle[id], values: lab.weighting[id] }));
    plot($('weighting-chart'), methods, { first: labFirst, unit: text('explore.sens.weighting.unit') });
    lineLegend($('weighting-legend'), [...methods].reverse()
      .map((line) => ({ key: `explore.sens.weighting.${line.id}`, colour: line.colour, dashed: line.dashed })));

    const set = lab.baselines[baselineSurface];
    const own = (entry) => entry.baseline[0] === T.station_baseline[0] && entry.baseline[1] === T.station_baseline[1];
    const shades = ['#b9c4bd', '#a3b1aa', '#8c9d96', '#748982', '#5d766f', '#46635c'];
    const lines = set.map((entry, i) => ({
      values: entry.series, colour: own(entry) ? C.recon : shades[i], width: own(entry) ? 2.4 : 1.3, entry,
    }));
    plot($('baseline-chart'), [...lines.filter((line) => !own(line.entry)), ...lines.filter((line) => own(line.entry))],
      { first: labFirst, unit: text('explore.sens.baseline.unit') });
    $('baseline-chart').setAttribute('aria-label',
      text('explore.sens.baseline.alt', { surface: text(`explore.sens.baseline.${baselineSurface}`).toLowerCase() }));
    lineLegend($('baseline-legend'), lines.map((line) => ({
      name: `${line.entry.baseline[0]}\u2013${line.entry.baseline[1]}`, colour: line.colour,
    })));
    const labYears = Array.from({ length: lab.years }, (_, i) => labFirst + i);
    fillTable($('baseline-table'), text('explore.sens.baseline.title'),
      [text('explore.sens.baseline.context'), text('explore.sens.baseline.stations'),
        text('explore.earth.trend', { from: labFirst, to: labFirst + lab.years - 1 })],
      set.map((entry) => [`${entry.baseline[0]}\u2013${entry.baseline[1]}`, format(entry.stations, 'int'),
        format(changeAlong(linearTrend(labYears, entry.series)), 'd2')]));
  }

  const build = () => seriesButtons(S.lines, order, nameKey, () => views.redraw());
  syncButtons = build();
  $('earth-year').addEventListener('input', (event) => { S.year = Number(event.target.value); views.redraw(); });
  $('earth-surface').addEventListener('change', (event) => {
    S.surface = event.target.value;
    S.region = regionsOf(S.surface)[0].id;
    fillRegions();
    views.redraw();
  });
  $('earth-region').addEventListener('change', (event) => { S.region = event.target.value; views.redraw(); });
  $('earth-treatment').addEventListener('change', (event) => { S.treatment = event.target.value; views.redraw(); });
  $('trend-from').addEventListener('change', (event) => { S.from = Number(event.target.value); views.redraw(); });
  $('baseline-surface').addEventListener('change', (event) => { baselineSurface = event.target.value; drawSensitivity(); });
  return { draw: () => { draw(); drawSensitivity(); }, rebuild: () => { syncButtons = build(); } };
}

// ---------------------------------------------------------------- start

async function show(dataset) {
  state.dataset = dataset;
  $('dataset').value = dataset;
  $('world-filters').hidden = dataset !== 'world';
  $('earth-filters').hidden = dataset !== 'earth';
  $('sensitivity').hidden = dataset !== 'earth';
  document.body.classList.toggle('earth-data', dataset === 'earth');
  const status = $('explore-status');
  if (!views[dataset]) {
    status.hidden = false;
    render(status, 'explore.loading');
    try {
      if (dataset === 'world') views.world = worldView(await load('worldExplorer'));
      else views.earth = earthView(...await Promise.all([load('earth'), load('earthLand'), load('earthLab')]));
    } catch (error) {
      console.error(error);
      render(status, 'status.failed');
      return;
    }
  }
  if (state.dataset !== dataset) return;
  status.hidden = true;
  views[dataset].rebuild();
  views.redraw();
}

async function start() {
  await loadContent('site', 'explore');
  applyCopy();
  views.redraw = register(() => {
    const view = views[state.dataset];
    if (!view) return;
    view.draw();
    remember();
  });
  $('dataset').addEventListener('change', (event) => show(event.target.value));
  onCopyChange(redrawAll);
  (document.fonts?.ready ?? Promise.resolve()).then(redrawAll);
  await show(state.dataset);
  const manifest = await load('worldManifest').catch(() => null);
  window.SimpleTemp = { review, refresh, modelVersion: manifest?.modelVersion, configHash: manifest?.configHash };
  document.documentElement.dataset.ready = 'true';
}

start().catch((error) => {
  console.error(error);
  const status = $('explore-status');
  status.hidden = false;
  status.textContent = 'The Explorer could not load its text or data. Reload to try again.';
});
