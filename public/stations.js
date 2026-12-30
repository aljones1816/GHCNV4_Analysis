// The explorer's station view: where the land stations are, when each one
// reported, and whether the record can use it. Everything here is read from
// NOAA's inventory and data file as the pipeline summarised them; nothing is
// estimated.

import { readTheme, svgElement } from './chart.js';
import { equalEarth, regional } from './story/projection.js';
import { createMap, landRings } from './story/worldmap.js';

const REGIONS = [
  { id: 'world', name: 'The world' },
  { id: 'north-america', name: 'North America', south: 12, north: 72, west: -168, east: -52 },
  { id: 'south-america', name: 'South America', south: -56, north: 13, west: -82, east: -34 },
  { id: 'europe', name: 'Europe', south: 35, north: 71, west: -11, east: 40 },
  { id: 'africa', name: 'Africa', south: -35, north: 37, west: -18, east: 52 },
  { id: 'asia', name: 'Asia', south: 5, north: 77, west: 40, east: 150 },
  { id: 'oceania', name: 'Australia and the Pacific', south: -48, north: 0, west: 110, east: 180 },
];

// What the dots can be coloured by. Each class is [upper limit, label]; the last has no limit.
const VIEWS = [
  { id: 'place', name: 'Nothing: one colour' },
  {
    id: 'start',
    name: 'When the record begins',
    classes: [[1900, 'Before 1900'], [1950, '1900–1949'], [1980, '1950–1979'], [Infinity, '1980 or later']],
    value: (names, i) => names.first[i],
  },
  {
    id: 'span',
    name: 'How long the record runs',
    classes: [[30, 'Under 30 years'], [60, '30–59'], [100, '60–99'], [Infinity, '100 or more']],
    value: (names, i) => names.last[i] - names.first[i] + 1,
  },
];

const count = (n) => n.toLocaleString('en-US');

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

async function file(name) {
  const response = await fetch(`data/${name}.json`);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function coordinate(value, positive, negative) {
  return `${Math.abs(value).toFixed(2)}° ${value >= 0 ? positive : negative}`;
}

/** A small bar chart in SVG: groups along the bottom, one bar per series in each. */
function bars(holder, { label, groups, series, unit = '', format = count }) {
  let last = null;
  const draw = () => {
    const theme = readTheme();
    const width = Math.max(280, Math.round(holder.clientWidth));
    const narrow = width < 560;
    const height = narrow ? 240 : 300;
    const margin = { top: 12, right: 8, bottom: narrow ? 44 : 30, left: 46 };
    const most = Math.max(...series.flatMap((each) => each.values));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(most / 4))).find((size) => most / size <= 5);
    const top = Math.ceil(most / step) * step;
    const svg = svgElement('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': label });
    const plot = { width: width - margin.left - margin.right, height: height - margin.top - margin.bottom };
    const y = (value) => margin.top + plot.height * (1 - value / top);
    for (let tick = 0; tick <= top + step / 2; tick += step) {
      svgElement('line', { x1: margin.left, x2: width - margin.right, y1: y(tick), y2: y(tick), stroke: tick ? theme.grid : theme.axis }, svg);
      svgElement('text', {
        x: margin.left - 6, y: y(tick) + 4, 'text-anchor': 'end', fill: theme.secondary, 'font-size': 12,
      }, svg).textContent = `${format(tick)}${unit}`;
    }
    const band = plot.width / groups.length;
    const bar = Math.max(2, Math.min(26, (band * 0.76) / series.length));
    groups.forEach((group, g) => {
      const middle = margin.left + band * (g + 0.5);
      series.forEach((each, k) => {
        const x = middle + (k - series.length / 2) * bar;
        const rect = svgElement('rect', {
          x, y: y(each.values[g]), width: bar - (series.length > 1 ? 1 : 0), height: y(0) - y(each.values[g]), fill: each.colour(theme),
        }, svg);
        svgElement('title', {}, rect).textContent = `${group}: ${format(each.values[g])}${unit} ${each.name}`;
      });
      // Labels that would collide on a narrow screen are thinned to every other one, or turned.
      const every = narrow && groups.length > 10 ? 2 : 1;
      if (g % every === 0) {
        svgElement('text', {
          x: middle, y: height - margin.bottom + 16, 'text-anchor': 'middle', fill: theme.secondary, 'font-size': narrow ? 11 : 12,
        }, svg).textContent = group;
      }
    });
    holder.replaceChildren(svg);
    last = width;
  };
  new ResizeObserver(() => {
    if (Math.round(holder.clientWidth) !== last && holder.clientWidth > 0) draw();
  }).observe(holder);
  draw();
  return { draw, set(next) { series = next; draw(); } };
}

export async function createStations(root, host) {
  const byId = (id) => root.querySelector(`#${id}`);
  const [stations, names, land, lab] = await Promise.all([file('stations'), file('station-names'), host.land(), host.labData()]);
  const rings = landRings(land);
  const decadeCount = Math.max(...stations.decades.map((mask) => 32 - Math.clz32(mask)));
  const decadeName = (index) => `${stations.first_decade + 10 * index}s`;
  const params = new URLSearchParams(window.location.search);

  const state = {
    decade: -1, // -1 is any decade
    region: 'world',
    view: 'place',
    usable: false,
    picked: -1,
  };

  /* ----- controls ----- */
  const decadeSelect = byId('stations-decade');
  decadeSelect.append(element('option', { value: '-1', textContent: 'Any decade' }));
  for (let d = decadeCount - 1; d >= 0; d--) decadeSelect.append(element('option', { value: String(d), textContent: `The ${decadeName(d)}` }));
  const regionSelect = byId('stations-region');
  for (const region of REGIONS) regionSelect.append(element('option', { value: region.id, textContent: region.name }));
  const viewSelect = byId('stations-view');
  for (const view of VIEWS) viewSelect.append(element('option', { value: view.id, textContent: view.name }));
  const usable = byId('stations-usable');

  /* ----- the map ----- */
  const plot = byId('stations-plot');
  let map = null;
  let shown = []; // indices of the stations drawn, for finding the one nearest a click
  const classOf = (view, i) => view.classes.findIndex(([limit]) => view.value(names, i) < limit);
  const visible = (i) => (state.decade < 0 || (stations.decades[i] >> state.decade) & 1)
    && (!state.usable || stations.baseline[i] === '1');

  const paint = ({ ctx, width, place, land: drawLand, frame, clip }) => {
    const theme = readTheme();
    const view = VIEWS.find((each) => each.id === state.view);
    const region = REGIONS.find((each) => each.id === state.region);
    ctx.save();
    clip();
    drawLand(rings, { fill: theme.map.land, stroke: region.south === undefined ? null : theme.map.coast });
    const zoomed = region.south !== undefined;
    const size = (zoomed ? 1.6 : 1) * (width < 520 ? 1.4 : width < 800 ? 1.8 : 2.2);
    // Dark to light would bury the rare classes; the sequence runs pale to dark with the longest or oldest darkest.
    const colours = view.classes
      ? (view.id === 'start' ? [...theme.sequence.slice(1)].reverse() : theme.sequence.slice(1))
      : [theme.series.raw];
    shown = [];
    const inFrame = (i) => !zoomed || (stations.lat[i] / 100 >= region.south && stations.lat[i] / 100 <= region.north
      && stations.lon[i] / 100 >= region.west && stations.lon[i] / 100 <= region.east);
    ctx.globalAlpha = view.classes ? 0.9 : 0.62;
    // Drawn class by class so that the darkest, which are the fewest, end up on top.
    for (let k = 0; k < colours.length; k++) {
      ctx.fillStyle = colours[view.id === 'start' ? colours.length - 1 - k : k];
      const wanted = view.id === 'start' ? colours.length - 1 - k : k;
      for (let i = 0; i < stations.count; i++) {
        if (!visible(i) || !inFrame(i)) continue;
        if (view.classes && classOf(view, i) !== wanted) continue;
        const [x, y] = place(stations.lon[i] / 100, stations.lat[i] / 100);
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
        shown.push(i);
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    frame(theme.axis);
    if (state.picked >= 0) {
      const [x, y] = place(stations.lon[state.picked] / 100, stations.lat[state.picked] / 100);
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, 2 * Math.PI);
      ctx.lineWidth = 2;
      ctx.strokeStyle = theme.ink;
      ctx.fillStyle = theme.page;
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2.5, 0, 2 * Math.PI);
      ctx.fillStyle = theme.ink;
      ctx.fill();
    }
  };

  const mountMap = () => {
    const region = REGIONS.find((each) => each.id === state.region);
    plot.replaceChildren();
    const projection = region.south === undefined ? equalEarth() : regional(region);
    // A region that is taller than it is wide is not allowed to fill more than a screen.
    const shape = (projection.right - projection.left) / (projection.top - projection.bottom);
    map = createMap(plot, projection, {
      label: `Map of weather stations: ${region.name.toLowerCase()}.`,
      most: Math.round(Math.min(window.innerHeight * 0.8, 600) * shape),
    });
    map.canvas.style.cursor = 'crosshair';
    map.canvas.addEventListener('click', (event) => {
      const box = map.canvas.getBoundingClientRect();
      const scale = map.size.width / box.width;
      const px = (event.clientX - box.left) * scale;
      const py = (event.clientY - box.top) * scale;
      let best = -1;
      let nearest = 24 * 24; // nothing further than this many pixels counts as a pick
      for (const i of shown) {
        const [x, y] = map.place(stations.lon[i] / 100, stations.lat[i] / 100);
        const d = (x - px) ** 2 + (y - py) ** 2;
        if (d < nearest) {
          nearest = d;
          best = i;
        }
      }
      if (best >= 0) pick(best);
    });
    map.show(paint);
  };

  /* ----- the legend and the count ----- */
  const legend = byId('stations-legend');
  const describe = () => {
    const theme = readTheme();
    const view = VIEWS.find((each) => each.id === state.view);
    legend.replaceChildren();
    if (view.classes) {
      const colours = view.id === 'start' ? [...theme.sequence.slice(1)].reverse() : theme.sequence.slice(1);
      view.classes.forEach(([, label], k) => {
        const swatch = element('span', { className: 'legend-swatch' });
        swatch.style.setProperty('--key', colours[k]);
        legend.append(element('span', { className: 'legend-item' }, [swatch, label]));
      });
    }
    legend.hidden = !view.classes;
    let all = 0;
    let withNormals = 0;
    for (let i = 0; i < stations.count; i++) {
      if (!(state.decade < 0 || (stations.decades[i] >> state.decade) & 1)) continue;
      all += 1;
      if (stations.baseline[i] === '1') withNormals += 1;
    }
    const when = state.decade < 0 ? 'in the archive' : `reporting in the ${decadeName(state.decade)}`;
    byId('stations-count').textContent = state.usable
      ? `${count(withNormals)} stations ${when} with 1961–1990 normals, of ${count(all)}.`
      : `${count(all)} stations ${when}; ${count(withNormals)} of them have 1961–1990 normals.`;
  };

  /* ----- one station ----- */
  const results = byId('stations-results');
  const facts = byId('stations-facts');
  const country = (i) => names.countries[names.id[i].slice(0, 2)] || '';
  function pick(i, { reveal = false } = {}) {
    state.picked = i;
    const lat = stations.lat[i] / 100;
    const lon = stations.lon[i] / 100;
    if (reveal) {
      // A station found by name may be outside the frame or the decade on show.
      const region = REGIONS.find((each) => each.id === state.region);
      const outside = region.south !== undefined && (lat < region.south || lat > region.north || lon < region.west || lon > region.east);
      if (outside) {
        state.region = 'world';
        regionSelect.value = 'world';
        mountMap();
      }
    }
    byId('stations-name').textContent = country(i) ? `${names.name[i]}, ${country(i)}` : names.name[i];
    const reported = [];
    for (let d = 0; d < decadeCount; d++) if ((stations.decades[i] >> d) & 1) reported.push(d);
    const span = names.last[i] - names.first[i] + 1;
    const rows = [
      ['Station id', names.id[i]],
      ['Position', `${coordinate(lat, 'N', 'S')}, ${coordinate(lon, 'E', 'W')}`],
      ['Elevation', names.elevation[i] === null ? 'Not recorded' : `${count(names.elevation[i])} m`],
      ['Record', `${names.first[i]}–${names.last[i]} (${span} ${span === 1 ? 'year' : 'years'} from first to last)`],
      ['Decades with data', `${reported.length} of the ${reported[reported.length - 1] - reported[0] + 1} it spans`],
      ['In the record?', stations.baseline[i] === '1'
        ? 'Yes: it has enough years in 1961–1990 for normals'
        : 'No: too few years in 1961–1990 to work out its normals'],
    ];
    facts.replaceChildren(...rows.flatMap(([term, value]) => [element('dt', { textContent: term }), element('dd', { textContent: value })]));
    byId('stations-note').textContent = 'First and last years are the first and last with any monthly value; there can be gaps between them.';
    map.redraw();
    host.params.set('station', names.id[i], '');
  }

  const find = byId('stations-find');
  const search = () => {
    const text = find.value.trim().toLowerCase();
    results.replaceChildren();
    if (text.length < 3) {
      results.hidden = true;
      return;
    }
    const found = [];
    for (let i = 0; i < stations.count && found.length < 200; i++) {
      if (names.name[i].toLowerCase().includes(text) || names.id[i].toLowerCase() === text) found.push(i);
    }
    // Names that start with what was typed come first, then the longest records.
    found.sort((a, b) => (names.name[b].toLowerCase().startsWith(text) - names.name[a].toLowerCase().startsWith(text))
      || (names.last[b] - names.first[b]) - (names.last[a] - names.first[a]));
    for (const i of found.slice(0, 8)) {
      const button = element('button', { type: 'button', className: 'text-button' }, [
        names.name[i], element('span', { textContent: ` ${country(i)}, ${names.first[i]}–${names.last[i]}` }),
      ]);
      button.addEventListener('click', () => {
        pick(i, { reveal: true });
        results.hidden = true;
      });
      results.append(element('li', {}, [button]));
    }
    if (!found.length) results.append(element('li', { textContent: 'No station has that in its name. NOAA abbreviates many of them: Central Park is “New York Cntrl Pk Twr”.' }));
    else if (found.length > 8) results.append(element('li', { textContent: `${found.length === 200 ? 'More than 200' : found.length} match; the eight longest records are listed.` }));
    results.hidden = false;
  };
  find.addEventListener('input', search);
  find.form?.addEventListener('submit', (event) => event.preventDefault());

  /* ----- the network over time ----- */
  const perDecade = Array.from({ length: decadeCount }, () => [0, 0]);
  for (let i = 0; i < stations.count; i++) {
    for (let d = 0; d < decadeCount; d++) {
      if (!((stations.decades[i] >> d) & 1)) continue;
      perDecade[d][0] += 1;
      if (stations.baseline[i] === '1') perDecade[d][1] += 1;
    }
  }
  const decadeChart = bars(byId('stations-decades'), {
    label: 'Bar chart of the number of stations reporting in each decade.',
    groups: perDecade.map((_, d) => decadeName(d)),
    series: [
      { name: 'stations reporting', values: perDecade.map((each) => each[0]), colour: (theme) => theme.sequence[1] },
      { name: 'with 1961–1990 normals', values: perDecade.map((each) => each[1]), colour: (theme) => theme.series.raw },
    ],
  });

  const yearSlider = byId('stations-year');
  const lastYear = lab.first_year + lab.years - 1;
  Object.assign(yearSlider, { min: lab.first_year, max: lastYear, value: lastYear });
  const bandSeries = () => {
    byId('stations-year-value').textContent = yearSlider.value;
    return [
      { name: 'of the land', values: lab.bands.land_area, colour: (theme) => theme.sequence[1] },
      { name: 'of the stations', values: lab.bands.stations[Number(yearSlider.value) - lab.first_year], colour: (theme) => theme.series.raw },
    ];
  };
  const bandChart = bars(byId('stations-bands'), {
    label: 'Bar chart of each latitude band’s share of the land and of the stations.',
    groups: lab.bands.names,
    series: bandSeries(),
    unit: '%',
    format: (value) => String(Math.round(value)),
  });
  yearSlider.addEventListener('input', () => bandChart.set(bandSeries()));

  /* ----- wiring ----- */
  const update = () => {
    describe();
    map.redraw();
  };
  decadeSelect.addEventListener('change', () => {
    state.decade = Number(decadeSelect.value);
    update();
  });
  viewSelect.addEventListener('change', () => {
    state.view = viewSelect.value;
    update();
  });
  usable.addEventListener('change', () => {
    state.usable = usable.checked;
    update();
  });
  regionSelect.addEventListener('change', () => {
    state.region = regionSelect.value;
    mountMap();
  });

  mountMap();
  describe();
  // A link can name a station: "?station=USW00094728#stations".
  const asked = host.params.get('station') || params.get('station');
  if (asked) {
    const i = names.id.indexOf(asked);
    if (i >= 0) pick(i, { reveal: true });
  }

  return {
    render() {
      describe();
      map.redraw();
      decadeChart.draw();
      bandChart.draw();
    },
  };
}
