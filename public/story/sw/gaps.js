// Chapter 5 of Simple World: the places with no thermometer. A grid whose
// lines can be moved, how alike nearby stations are, a hidden thermometer
// estimated from its neighbours, and the whole estimated field beside the
// true one.

import { isNumber } from '../../stats.js';
import { parseRow } from '../../gridmath.js';
import {
  boxNeighbours, estimateSeries, fillField, rmse,
} from '../estimate.js';
import { axes, createPlot, pathThrough } from '../plot.js';
import { svgElement } from '../../chart.js';
import { drawScale, hatch } from '../worldmap.js';
import {
  chartFigure, fill, keyName, plain, signed, whole,
} from '../stepper.js';
import {
  dot, hundredths, landRings, line, paintWorld, pick, reporting, worldMap, worldPalette, yearControl,
} from './world.js';
import { occupiedBoxes } from './faults.js';

/** Slide the grid's lines and watch which boxes count as measured. */
export async function swShift(figure, { load }) {
  const world = await load('simpleworld');
  const { map } = worldMap(figure);
  const { stations } = world;
  const size = world.grid.size;
  const year = world.baseline[1];
  const used = stations.id.map((_, i) => i).filter((i) => stations.used[i] && reporting(stations, i, year));
  const slider = figure.querySelector('input[type="range"]');
  const output = figure.querySelector('output');
  slider.max = size - 1;
  const counts = Array.from({ length: size }, (_, shift) => occupiedBoxes(stations, used, size, shift).length);

  const draw = () => {
    const shift = Number(slider.value);
    const theme = worldPalette();
    const boxes = occupiedBoxes(stations, used, size, shift);
    output.textContent = `${shift}°`;
    map.show((tools) => {
      const { ctx } = tools;
      paintWorld(tools, world, theme, { names: false, lines: false });
      ctx.save();
      tools.clip();
      for (const box of boxes) {
        tools.box(box.south, box.west, size);
        ctx.fillStyle = theme.series.raw;
        ctx.globalAlpha = 0.3;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = theme.lines;
      ctx.lineWidth = 0.75;
      for (let lat = -90 + size; lat < 90; lat += size) {
        ctx.beginPath();
        ctx.moveTo(...tools.place(-180, lat));
        ctx.lineTo(...tools.place(180, lat));
        ctx.stroke();
      }
      for (let lon = -180 + shift; lon < 180; lon += size) {
        ctx.beginPath();
        ctx.moveTo(...tools.place(lon, -90));
        ctx.lineTo(...tools.place(lon, 90));
        ctx.stroke();
      }
      ctx.restore();
      const radius = tools.width < 520 ? 1.3 : 1.9;
      for (const i of used) dot(ctx, tools.place(stations.lon[i], stations.lat[i]), { radius, fill: theme.ink });
    });
    fill(figure, {
      shift: `${shift}°`, occupied: boxes.length, fewest: Math.min(...counts), most: Math.max(...counts), stations: used.length, year,
    });
  };
  slider.addEventListener('input', draw);
  draw();
  return { redraw: draw };
}

/** How alike two stations' anomalies are, against how far apart they stand. */
export async function swCorrelation(figure, { load }) {
  const world = await load('simpleworld');
  const data = world.story.correlations;
  const reach = 5000;
  const bins = data.bins.filter((bin) => bin.to_km <= reach && isNumber(bin.median));
  const middle = (bin) => (bin.from_km + bin.to_km) / 2;
  const near = bins[0];
  const far = bins.find((bin) => bin.from_km >= 1000) || bins[bins.length - 1];
  const distant = bins.find((bin) => bin.from_km >= 3000) || bins[bins.length - 1];
  fill(figure, {
    stations: whole(data.stations),
    pairs: whole(data.pairs),
    'first-year': data.first_year,
    'near-km': whole(near.to_km),
    'near-median': near.median.toFixed(2),
    'far-from': whole(far.from_km),
    'far-to': whole(far.to_km),
    'far-median': far.median.toFixed(2),
    'distant-from': whole(distant.from_km),
    'distant-median': distant.median.toFixed(2),
  });

  const plot = createPlot(figure.querySelector('.stage'), { label: figure.dataset.label, shape: { ratio: 0.5, least: 250, most: 380 } });
  const draw = () => {
    const theme = worldPalette();
    plot.show((svg, size) => {
      const { x, y } = axes(svg, size, {
        x: { domain: [0, reach], title: 'Distance between two stations, km' },
        y: { domain: [-0.25, 1], ticks: [-0.25, 0, 0.25, 0.5, 0.75, 1], decimals: 2, title: 'Correlation' },
      }, theme);
      data.sample.km.forEach((km, i) => {
        if (km > reach) return;
        svgElement('circle', { cx: x(km), cy: y(Math.max(-0.25, data.sample.correlation[i])), r: 1.6, fill: theme.context, opacity: 0.55 }, svg);
      });
      const band = pathThrough(bins.map((bin) => [x(middle(bin)), y(bin.high)]))
        + pathThrough(bins.slice().reverse().map((bin) => [x(middle(bin)), y(Math.max(-0.25, bin.low))])).replace('M', 'L');
      svgElement('path', { d: `${band}Z`, fill: theme.series.raw, opacity: 0.14 }, svg);
      svgElement('path', { d: pathThrough(bins.map((bin) => [x(middle(bin)), y(bin.median)])), fill: 'none', stroke: theme.series.raw, 'stroke-width': 2.2 }, svg);
    });
  };
  draw();
  return { redraw: draw };
}

const SHOWN_YEARS = 6;

/** Hide one thermometer, estimate it from its neighbours, compare with what it recorded, then with the truth. */
export async function swHide(figure, { load }) {
  const world = await load('simpleworld');
  const data = world.story.withheld;
  const { stations } = world;
  const picker = figure.querySelector('[data-role="stations"]');
  const options = { radiusKm: data.method.radius_km, most: data.method.max_neighbours };
  // Every month is scored; the chart shows the first few years, where single months can be told apart.
  const shownMonths = Math.min(data.months, SHOWN_YEARS * 12);
  const xs = Array.from({ length: shownMonths }, (_, i) => data.first_year + (i + 0.5) / 12);
  const labels = xs.map((_, i) => `Month ${(i % 12) + 1}, year ${data.first_year + Math.floor(i / 12)}`);

  const sample = data.sample.map((each) => {
    const near = each.neighbours.map((neighbour) => ({ km: neighbour.km, anomaly: hundredths(neighbour.anomaly) })).sort((a, b) => a.km - b.km);
    const recorded = hundredths(each.anomaly);
    const truth = hundredths(each.truth);
    const estimate = estimateSeries(near, data.months, options);
    return {
      ...each, recorded, truth, estimate, name: stations.name[each.station],
    };
  });
  let current = 0;
  const buttons = sample.map((each, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${each.name}, ${whole(each.nearest_km)} km`;
    button.addEventListener('click', () => {
      current = i;
      made.steps.redraw();
    });
    picker.append(button);
    return button;
  });

  const everywhere = data.everywhere;
  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    const each = sample[current];
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === current)));
    const shown = (list) => list.slice(0, shownMonths);
    const all = sample.flatMap((one) => shown(one.recorded).concat(shown(one.estimate))).filter(isNumber).map(Math.abs);
    const half = Math.ceil(Math.max(...all));
    const base = {
      xs, labels, domain: [data.first_year, data.first_year + SHOWN_YEARS], pointNoun: 'month', range: [-half, half],
    };
    const series = { estimate: shown(each.estimate), recorded: shown(each.recorded), truth: shown(each.truth) };
    const estimate = line('estimate', theme.estimate, series.estimate);
    return {
      values: {
        station: each.name,
        nearest: `${whole(each.nearest_km)} km`,
        neighbours: each.neighbours.length,
        miss: plain(rmse(each.estimate, each.recorded), 2),
        'miss-truth': plain(rmse(each.estimate, each.truth), 2),
        'own-error': plain(rmse(each.recorded, each.truth), 2),
        spread: plain(each.spread, 1),
        'all-stations': everywhere.stations,
        'all-miss': plain(everywhere.rmse_median, 2),
        'all-miss-truth': plain(everywhere.rmse_truth_median, 2),
        'all-own-error': plain(everywhere.station_error_median, 2),
        'all-spread': plain(everywhere.spread_median, 1),
        'shown-first': data.first_year,
        'shown-last': data.first_year + SHOWN_YEARS - 1,
        'scored-last': data.first_year + data.months / 12 - 1,
      },
      how: [null, 'fade', 'fade'],
      models: [
        {
          ...base,
          keys: ['estimate'],
          layers: [estimate],
          rows: [pick('estimate', name('estimate'), theme.estimate, series.estimate)],
        },
        {
          ...base,
          keys: ['estimate', 'recorded'],
          layers: [line('recorded', theme.series.raw, series.recorded, { thin: true }), estimate],
          rows: [pick('estimate', name('estimate'), theme.estimate, series.estimate), pick('recorded', name('recorded'), theme.series.raw, series.recorded)],
        },
        {
          ...base,
          keys: ['estimate', 'recorded', 'truth'],
          layers: [line('recorded', theme.series.raw, series.recorded, { thin: true, faded: true }), line('truth', theme.truth, series.truth, { thin: true }), estimate],
          rows: [
            pick('estimate', name('estimate'), theme.estimate, series.estimate),
            pick('truth', name('truth'), theme.truth, series.truth),
            pick('recorded', name('recorded'), theme.series.raw, series.recorded),
          ],
        },
      ],
    };
  });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}

const LIMIT = 2.5;
const colourOf = (value, theme) => {
  const step = Math.min(4, Math.floor((Math.abs(value) / LIMIT) * 5));
  if (Math.abs(value) < LIMIT / 10) return theme.map.middle;
  return value < 0 ? theme.map.cool[step] : theme.map.warm[step];
};

/**
 * One year of the planet as grid boxes: what was measured, the same with its
 * gaps estimated, the true field, and the difference. data-domain="land"
 * shows the land alone; "planet" adds the sea.
 */
export async function swReveal(figure, { load }) {
  const [world, fields] = await Promise.all([load('simpleworld'), load('simpleworld-fields')]);
  const { map } = worldMap(figure);
  const planet = figure.dataset.domain === 'planet';
  const rings = landRings(world);
  const size = fields.size;
  const neighbours = boxNeighbours(fields.lat, fields.lon);
  const views = [...figure.querySelectorAll('[data-view]')];
  let view = views.find((button) => button.getAttribute('aria-pressed') === 'true')?.dataset.view || 'measured';
  const cache = new Map();

  // For one year and one surface: the measured boxes, the same with gaps estimated, and the truth.
  const layer = (year, surface) => {
    const key = `${surface}${year}`;
    if (!cache.has(key)) {
      const weights = fields[`${surface}_weight`];
      const measured = parseRow(fields.observed[surface][year - 1]);
      const filled = fillField(measured, weights, neighbours);
      cache.set(key, { weights, measured, filled: filled.field, estimated: filled.estimated, truth: parseRow(fields.truth[surface][year - 1]) });
    }
    return cache.get(key);
  };
  const shown = (data) => {
    if (view === 'measured') return data.measured;
    if (view === 'filled') return data.filled;
    if (view === 'truth') return data.truth.map((value, i) => (data.weights[i] > 0 ? value : null));
    return data.filled.map((value, i) => (isNumber(value) && isNumber(data.truth[i]) ? value - data.truth[i] : null));
  };

  const scale = figure.querySelector('.scale');
  const draw = (year) => {
    const theme = worldPalette();
    const surfaces = planet ? ['ocean', 'land'] : ['land'];
    if (scale) drawScale(scale, [...theme.map.cool.slice().reverse(), theme.map.middle, ...theme.map.warm], [`−${LIMIT}`, `+${LIMIT}`], ' °C');
    map.show((tools) => {
      const { ctx } = tools;
      paintWorld(tools, world, theme, { names: false, relief: false, lines: false, fade: 0.5 });
      const marks = hatch(ctx, theme.estimate, 5);
      for (const surface of surfaces) {
        const data = layer(year, surface);
        const values = shown(data);
        ctx.save();
        tools.clip();
        if (surface === 'land') tools.clipToLand(rings);
        values.forEach((value, i) => {
          if (!isNumber(value)) return;
          tools.box(fields.lat[i] - size / 2, fields.lon[i] - size / 2, size);
          ctx.fillStyle = colourOf(value, theme);
          ctx.fill();
          if (view === 'filled' && data.estimated[i]) {
            ctx.fillStyle = marks;
            ctx.fill();
          }
        });
        ctx.restore();
      }
      tools.land(rings, { stroke: theme.coast, lineWidth: 1 });
      tools.frame(theme.coast, 1);
    });

    const series = planet
      ? { measured: world.series.planet_adjusted, filled: world.series.planet_filled, truth: world.truth.planet }
      : { measured: world.series.land_homogenized, filled: world.series.land_filled, truth: world.truth.land };
    const land = layer(year, 'land');
    const count = (list, weights) => list.filter((value, i) => isNumber(value) && weights[i] > 0).length;
    const boxes = (which) => surfaces.reduce((sum, surface) => sum + count(layer(year, surface)[which], layer(year, surface).weights), 0);
    const all = surfaces.reduce((sum, surface) => sum + layer(year, surface).weights.filter((weight) => weight > 0).length, 0);
    const value = (list) => (isNumber(list[year - 1]) ? signed(list[year - 1], 2) : 'no value');
    fill(figure, {
      year,
      'measured-boxes': boxes('measured'),
      'filled-boxes': boxes('filled') - boxes('measured'),
      'empty-boxes': all - boxes('filled'),
      'all-boxes': all,
      'measured-mean': value(series.measured),
      'filled-mean': value(series.filled),
      'true-mean': value(series.truth),
      'land-measured': count(land.measured, land.weights),
    });
    for (const node of figure.querySelectorAll('[data-when]')) {
      const states = node.dataset.when.split(/\s+/);
      if (states.some((state) => state.startsWith('view:'))) node.hidden = !states.includes(`view:${view}`);
    }
  };

  const control = yearControl(figure, { first: 14, last: world.years, start: Number(figure.dataset.year) || 60, show: draw });
  for (const button of views) {
    button.addEventListener('click', () => {
      view = button.dataset.view;
      views.forEach((each) => each.setAttribute('aria-pressed', String(each === button)));
      control.redraw();
    });
  }
  return { redraw: control.redraw };
}
