// The explorer's Simple World: the simulated planet from the story, to take
// apart. Any of the seven worlds, any step of the method, against the true
// record; and any one station, with what it recorded, what was true there,
// and every change made to it.
//
// Nothing here is worked out afresh. Every line and every number is read from
// the files the model wrote (python3 -m simpleworld), so this page cannot
// disagree with the model.

import { createChart, formatNumber, readTheme } from './chart.js';
import { isNumber } from './stats.js';

const DEGREES = '\u00a0°C';
const SHAPE = { ratio: 0.46, least: 240, most: 380 };
const ORDER = ['canonical', 'flat', 'cooling', 'regional', 'sparse', 'breaks', 'rough'];
const SHORT = {
  canonical: 'The story’s world', flat: 'No change', cooling: 'Cooling', regional: 'Uneven warming',
  sparse: 'Few stations', breaks: 'Faulty stations', rough: 'Local weather',
};
// Each surface's records, in the order the story builds them. Each is compared with the truth of what it measures.
const SURFACES = {
  land: {
    name: 'Land',
    truth: 'land',
    methods: [
      ['naive_absolute', 'Average of every thermometer'],
      ['naive_anomaly', 'Average of every anomaly'],
      ['land_raw', 'Boxes, weighted by area'],
      ['land_homogenized', '… with station shifts removed'],
      ['land_filled', '… and gaps estimated'],
    ],
    start: ['land_raw', 'land_filled'],
  },
  ocean: {
    name: 'Sea',
    truth: 'ocean',
    methods: [['ocean_raw', 'Boxes, as measured'], ['ocean_corrected', '… with instrument offsets removed']],
    start: ['ocean_raw', 'ocean_corrected'],
  },
  planet: {
    name: 'Planet',
    truth: 'planet',
    methods: [
      ['planet_raw', 'Land and sea, nothing corrected'],
      ['planet_adjusted', '… with corrections'],
      ['planet_filled', '… and gaps estimated'],
    ],
    start: ['planet_raw', 'planet_filled'],
  },
};
const DASHES = [{ dash: 'dot' }, { dash: 'long' }, { thin: true }, { dash: 'short' }, {}];
const KINDS = { relocation: 'Moved', instrument: 'New instrument' };

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

const signed = (value, decimals = 2) => (isNumber(value) ? `${formatNumber(value, decimals, { sign: true })}${DEGREES}` : '–');
const plain = (value, decimals = 2) => (isNumber(value) ? `${formatNumber(Math.abs(value), decimals)}${DEGREES}` : '–');

function legendItem(color, name, style = {}) {
  const key = element('span', { className: `legend-key ${style.dash || ''} ${style.thin && !style.dash ? 'thin' : ''}` });
  key.style.setProperty('--key', color);
  return element('span', { className: 'legend-item' }, [key, name]);
}

function table(columns, rows) {
  return element('table', {}, [
    element('thead', {}, [element('tr', {}, columns.map((textContent) => element('th', { scope: 'col', textContent })))]),
    element('tbody', {}, rows.map(([name, ...cells]) => element('tr', {}, [
      element('th', { scope: 'row', textContent: name }),
      ...cells.map((textContent) => element('td', { textContent })),
    ]))),
  ]);
}

function pressed(buttons, isOn) {
  for (const button of buttons) button.setAttribute('aria-pressed', String(isOn(button)));
}

function download(name, header, rows) {
  const text = [header, ...rows].map((row) => row.map((cell) => (cell === null || cell === undefined ? '' : cell)).join(',')).join('\n');
  const link = element('a', { href: URL.createObjectURL(new Blob([`${text}\n`], { type: 'text/csv' })), download: name });
  link.click();
  URL.revokeObjectURL(link.href);
}

export async function createSimple(root) {
  const byId = (id) => root.querySelector(`#${id}`);
  const status = byId('simple-status');
  const read = (name) => fetch(`data/${name}.json`).then((response) => {
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response.json();
  });

  let world;
  try {
    world = await read('simpleworld');
  } catch (error) {
    status.textContent = 'Simple World’s data didn’t load. Reload the page to try again.';
    throw error;
  }
  status.hidden = true;
  for (const hidden of root.querySelectorAll('[data-waits]')) hidden.hidden = false;
  const years = Array.from({ length: world.years }, (_, i) => i + 1);

  /* ---------- The methods against the truth ---------- */

  const state = { scenario: 'canonical', surface: 'planet', shown: new Set(SURFACES.planet.start), difference: false };
  const recordChart = createChart(byId('simple-record-plot'), { label: '', shape: SHAPE });

  const scenarioButtons = ORDER.filter((name) => world.scenarios[name]).map((name) => {
    const button = element('button', { type: 'button', className: 'quiet-button', textContent: SHORT[name] });
    button.dataset.scenario = name;
    button.addEventListener('click', () => {
      state.scenario = name;
      drawRecord();
    });
    return button;
  });
  byId('simple-scenarios').replaceChildren(...scenarioButtons);

  const surfaceButtons = Object.entries(SURFACES).map(([id, surface]) => {
    const button = element('button', { type: 'button', className: 'quiet-button', textContent: surface.name });
    button.dataset.surface = id;
    button.addEventListener('click', () => {
      state.surface = id;
      state.shown = new Set(surface.start);
      drawRecord();
    });
    return button;
  });
  byId('simple-surfaces').replaceChildren(...surfaceButtons);

  const differenceBox = byId('simple-difference');
  differenceBox.addEventListener('change', () => {
    state.difference = differenceBox.checked;
    drawRecord();
  });

  function drawRecord() {
    const theme = readTheme();
    const scenario = world.scenarios[state.scenario];
    const surface = SURFACES[state.surface];
    const truth = scenario.truth[surface.truth];
    pressed(scenarioButtons, (button) => button.dataset.scenario === state.scenario);
    pressed(surfaceButtons, (button) => button.dataset.surface === state.surface);

    const methods = surface.methods.map(([id, name], i) => ({
      id, name, values: scenario.series[id], score: scenario.scores[id],
      color: i === surface.methods.length - 1 ? theme.series.adjusted : theme.series.raw,
      ...DASHES[DASHES.length - surface.methods.length + i],
    }));
    byId('simple-methods').replaceChildren(...methods.map((method) => {
      const box = element('input', { type: 'checkbox', checked: state.shown.has(method.id) });
      box.addEventListener('change', () => {
        if (box.checked) state.shown.add(method.id);
        else state.shown.delete(method.id);
        drawRecord();
      });
      return element('label', { className: 'check' }, [box, ` ${method.name}`]);
    }));

    const lines = methods.filter((method) => state.shown.has(method.id));
    const gap = (values) => values.map((value, i) => (isNumber(value) && isNumber(truth[i]) ? value - truth[i] : null));
    const drawn = state.difference
      ? lines.map((line) => ({ ...line, values: gap(line.values) }))
      : [{ id: 'truth', name: 'The true average', color: theme.ink, thin: true, values: truth }, ...lines];
    recordChart.update({
      label: `Line chart of Simple World’s ${surface.name.toLowerCase()} temperature: ${state.difference ? 'each record minus the true average' : 'records and the true average'}.`,
      xs: years,
      labels: years.map((year) => `Year ${year}`),
      domain: [1, world.years],
      layers: drawn.map((line) => ({ id: line.id, color: line.color, kind: 'annual', values: line.values, thin: line.thin, dash: line.dash })),
      rows: drawn.map((line) => ({ name: line.name, color: line.color, dash: line.dash, values: line.values })),
    }, theme);
    byId('simple-record-legend').replaceChildren(...drawn.map((line) => legendItem(line.color, line.name, line)));
    byId('simple-record-sub').textContent = `${scenario.title}. ${surface.name}, yearly, in °C ${state.difference ? 'above or below the true average' : `from the average of years ${world.baseline.join('–')}`}. ${scenario.stations_used} of ${scenario.station_count} stations used.`;

    byId('simple-record-table').replaceChildren(table(
      ['Record', 'From year', 'Typical miss', 'Typical miss, shared years', 'Average miss', 'Trend a century', 'True trend'],
      methods.map((method) => (method.score ? [
        method.name,
        String(method.score.first_year),
        plain(method.score.rmse),
        method.score.common ? plain(method.score.common.rmse) : '–',
        signed(method.score.bias),
        signed(method.score.trend_c_per_century),
        signed(method.score.true_trend_c_per_century),
      ] : [method.name, 'No value', '–', '–', '–', '–', '–'])),
    ));
    // A record with no value in any year is a result too, and is said, not hidden.
    const empty = methods.filter((method) => !method.score && !method.values.some(isNumber));
    byId('simple-record-note').textContent = empty.length
      ? `${empty.length === methods.length ? 'None of these records has a value' : `${empty.length} of these ${methods.length} records have no value`} in any year of this world. `
        + 'The method averages each hemisphere separately and will not report an average for a hemisphere with no measurement in it, and no station in this world’s Southern Hemisphere ever reports. '
        + 'The planet’s average can still be formed, because the sea is measured in both hemispheres.'
      : '';
  }

  byId('simple-record-csv').addEventListener('click', () => {
    const scenario = world.scenarios[state.scenario];
    const surface = SURFACES[state.surface];
    const ids = surface.methods.map(([id]) => id);
    download(
      `simple-world-${state.scenario}-${state.surface}.csv`,
      ['year', 'truth', ...ids],
      years.map((year, i) => [year, scenario.truth[surface.truth][i], ...ids.map((id) => scenario.series[id][i])]),
    );
  });

  /* ---------- One station ---------- */

  const stations = world.stations;
  const stationChart = createChart(byId('simple-station-plot'), { label: '', shape: SHAPE });
  const picker = byId('simple-station');
  const landmass = Object.fromEntries(world.landmasses.map((each) => [each.id, each.name]));
  const groups = new Map();
  stations.id.forEach((_, i) => {
    const place = landmass[stations.landmass[i]] || stations.landmass[i];
    if (!groups.has(place)) groups.set(place, []);
    groups.get(place).push(i);
  });
  picker.replaceChildren(...[...groups].map(([place, members]) => {
    const group = element('optgroup', { label: place });
    members.sort((a, b) => stations.name[a].localeCompare(stations.name[b]));
    group.append(...members.map((i) => element('option', { value: String(i), textContent: stations.name[i] })));
    return group;
  }));
  const start = world.story?.relocation?.station;
  let chosen = Number.isInteger(start) ? start : 0;
  picker.value = String(chosen);
  let series = null; // simpleworld-stations.json, fetched when this part is first drawn

  function drawStation() {
    if (!series) return;
    const theme = readTheme();
    const degrees = (list) => list.map((value) => (value === null ? null : value / 100));
    const lines = [
      { id: 'truth', name: 'True temperature at the site', color: theme.ink, thin: true, values: degrees(series.truth[chosen]) },
      { id: 'recorded', name: 'As recorded', color: theme.series.raw, values: degrees(series.anomaly[chosen]) },
      { id: 'adjusted', name: 'After shifts are removed', color: theme.series.adjusted, dash: 'short', values: degrees(series.adjusted[chosen]) },
    ];
    stationChart.update({
      label: `Line chart of the station ${stations.name[chosen]}: what it recorded, the same after its shifts are removed, and the true temperature at the site.`,
      xs: years,
      labels: years.map((year) => `Year ${year}`),
      domain: [1, world.years],
      layers: lines.map((line) => ({ id: line.id, color: line.color, kind: 'annual', values: line.values, thin: line.thin, dash: line.dash })),
      rows: lines.map((line) => ({ name: line.name, color: line.color, dash: line.dash, values: line.values })),
    }, theme);
    byId('simple-station-legend').replaceChildren(...lines.map((line) => legendItem(line.color, line.name, line)));

    const side = (value, positive, negative) => `${Math.abs(value).toFixed(1)}°${value >= 0 ? positive : negative}`;
    const closed = stations.closed[chosen];
    byId('simple-station-sub').textContent = `${stations.name[chosen]}, ${landmass[stations.landmass[chosen]] || stations.landmass[chosen]}: ${side(stations.lat[chosen], 'N', 'S')}, ${side(stations.lon[chosen], 'E', 'W')}, first sited at ${stations.site_m[chosen]} m. `
      + `Open from year ${stations.opened[chosen]}${closed ? ` to year ${closed}` : ''}. Yearly, in °C from its own average over years ${world.baseline.join('–')}.`;
    byId('simple-station-note').textContent = stations.used[chosen]
      ? ''
      : 'This station has too few years inside the reference period to have a normal, so it has no anomalies and the reconstruction cannot use it. The true temperature at its site is shown alone.';

    const events = stations.events.filter((event) => event.station === chosen).sort((a, b) => a.year - b.year || a.month - b.month);
    byId('simple-station-events').replaceChildren(events.length
      ? table(
        ['Change', 'When', 'Effect on its readings', 'In the station’s logbook'],
        events.map((event) => [
          event.kind === 'relocation' ? `${KINDS.relocation}, ${event.from_m} m to ${event.to_m} m` : KINDS[event.kind] || event.kind,
          `Year ${event.year}, month ${event.month}`,
          signed(event.shift_c),
          event.documented ? 'Yes' : 'No',
        ]),
      )
      : element('p', { className: 'bench-note', textContent: 'Nothing about this station changed while it was open.' }));
  }

  picker.addEventListener('change', () => {
    chosen = Number(picker.value);
    drawStation();
  });
  byId('simple-station-csv').addEventListener('click', () => {
    if (!series) return;
    download(
      `simple-world-station-${stations.name[chosen].toLowerCase().replace(/[^a-z]+/g, '-')}.csv`,
      ['year', 'recorded_c', 'recorded_anomaly_c', 'adjusted_anomaly_c', 'true_anomaly_c'],
      years.map((year, i) => [year, ...['recorded', 'anomaly', 'adjusted', 'truth'].map((key) => {
        const value = series[key][chosen][i];
        return value === null ? null : (value / 100).toFixed(2);
      })]),
    );
  });

  read('simpleworld-stations').then((file) => {
    // The two files must come from the same run of the model.
    if (file.fingerprint !== world.fingerprint) throw new Error('Simple World’s station file is from another run of the model.');
    series = file;
    drawStation();
  }).catch((error) => {
    byId('simple-station-note').textContent = 'The station records didn’t load. Reload the page to try again.';
    console.error(error);
  });

  const render = () => {
    if (root.hidden) return;
    drawRecord();
    drawStation();
  };
  render();
  return { render };
}
