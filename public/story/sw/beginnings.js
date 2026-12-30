// Chapters 1 and 2 of Simple World: the planet and its thermometers, one
// station's record, the plain average that misleads, and anomalies.

import { isNumber, linearTrend, mean } from '../../stats.js';
import { yearlyMeans } from '../estimate.js';
import {
  chartFigure, fill, keyName, plain, signed,
} from '../stepper.js';
import {
  dot, hundredths, line, paintWorld, pick, reporting, worldMap, worldPalette, yearAxis, yearControl,
} from './world.js';

/** The planet, bare (data-mode="plate") or with the thermometers reporting in a chosen year. */
export async function swWorld(figure, { load }) {
  const world = await load('simpleworld');
  const { map } = worldMap(figure);
  const stations = world.stations;
  const network = figure.dataset.mode !== 'plate';
  let year = world.years;

  const draw = () => {
    const theme = worldPalette();
    map.show((tools) => {
      paintWorld(tools, world, theme);
      if (!network) return;
      const radius = tools.width < 520 ? 1.5 : 2.2;
      stations.id.forEach((_, i) => {
        if (reporting(stations, i, year)) dot(tools.ctx, tools.place(stations.lon[i], stations.lat[i]), { radius, fill: theme.ink, ring: theme.ground, ringWidth: 0.5 });
      });
    });
    if (!network) return;
    let south = 0;
    let lowlands = 0;
    let count = 0;
    stations.id.forEach((_, i) => {
      if (!reporting(stations, i, year)) return;
      count += 1;
      if (stations.lat[i] < 0) south += 1;
      if (stations.region[i] === 'rhomba-lowlands') lowlands += 1;
    });
    fill(figure, { year, count, south, lowlands });
  };

  if (network) {
    const control = yearControl(figure, {
      first: 1, last: world.years, start: world.years, show: (chosen) => {
        year = chosen;
        draw();
      },
    });
    return { redraw: control.redraw };
  }
  draw();
  return { redraw: draw };
}

/** One station's first twenty years: every month, then one number a year. */
export async function swFirst(figure, { load }) {
  const world = await load('simpleworld');
  const first = world.story.first_station;
  const monthly = hundredths(first.monthly);
  const years = monthly.length / 12;
  const xs = monthly.map((_, i) => first.first_year + (i + 0.5) / 12);
  const labels = xs.map((_, i) => `Month ${(i % 12) + 1}, year ${first.first_year + Math.floor(i / 12)}`);
  const yearly = yearlyMeans(monthly, 10);
  const level = monthly.map((_, i) => yearly[Math.floor(i / 12)]);
  const present = monthly.filter(isNumber);
  const values = {
    station: world.stations.name[first.station],
    warmest: plain(Math.max(...present), 0),
    coldest: plain(Math.min(...present), 0),
    'first-mean': plain(yearly.find(isNumber), 1),
    'yearly-low': plain(Math.min(...yearly.filter(isNumber)), 1),
    'yearly-high': plain(Math.max(...yearly.filter(isNumber)), 1),
    closed: world.stations.closed[first.station],
  };
  const base = { xs, labels, domain: [first.first_year, first.first_year + years], pointNoun: 'month', format: (value) => plain(value, 1) };

  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    return {
      values,
      how: [null, 'fade'],
      models: [
        {
          ...base,
          keys: ['monthly'],
          layers: [line('monthly', theme.series.raw, monthly)],
          rows: [pick('monthly', name('monthly'), theme.series.raw, monthly)],
        },
        {
          ...base,
          keys: ['monthly', 'yearly'],
          layers: [line('monthly', theme.series.raw, monthly, { faded: true }), line('yearly', theme.ink, level)],
          rows: [pick('yearly', name('yearly'), theme.ink, level), pick('monthly', name('monthly'), theme.series.raw, monthly)],
        },
      ],
    };
  });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}

/** The plain average of every thermometer, the station that pulls it down, and the truth. */
export async function swAverage(figure, { load }) {
  const world = await load('simpleworld');
  const axis = yearAxis(world);
  const newcomer = world.story.newcomer;
  const { stations } = world;
  const average = world.absolute;
  const without = newcomer.without;
  const opened = newcomer.opened_year;
  const early = 20;
  const upTo = (list, last) => list.map((value, i) => (i < last ? value : null));
  const drop = average[newcomer.year - 1] - without[newcomer.year - 1];
  const naive = world.series.naive_absolute;
  const truth = world.truth.land;
  const score = world.scores.naive_absolute;
  const start = mean(average.slice(0, 3));
  const lowest = Math.min(...average.slice(0, 60));

  const values = {
    newcomer: stations.name[newcomer.station],
    'newcomer-year': opened,
    before: newcomer.stations_before,
    'own-mean': plain(newcomer.own_mean_c, 1),
    'others-mean': plain(newcomer.others_mean_c, 1),
    drop: plain(Math.abs(drop), 1),
    'drop-year': newcomer.year,
    start: plain(start, 1),
    fall: plain(start - lowest, 1),
    'naive-trend': signed(score.trend_c_per_century, 2),
    'true-trend': signed(score.true_trend_c_per_century, 2),
    'naive-miss': plain(score.rmse, 2),
    'true-level': plain(mean(world.truth.land_absolute), 1),
    'naive-level': plain(mean(average.slice(110, 140)), 1),
  };

  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    const absolute = { ...axis, format: (value) => plain(value, 1) };
    const close = { ...absolute, domain: [1, early], range: [Math.floor(Math.min(...average.slice(0, early))), Math.ceil(Math.max(...without.slice(0, early)))] };
    return {
      values,
      how: [null, 'tween', 'fade', 'fade'],
      models: [
        {
          ...close,
          keys: ['average'],
          layers: [line('without', theme.context, upTo(average, opened - 1), { thin: true, dash: 'short' }), line('average', theme.series.raw, upTo(average, opened - 1))],
          rows: [pick('average', name('average'), theme.series.raw, upTo(average, opened - 1))],
        },
        {
          ...close,
          keys: ['average', 'without'],
          layers: [line('without', theme.context, upTo(without, early), { thin: true, dash: 'short' }), line('average', theme.series.raw, upTo(average, early))],
          events: [{ at: opened, label: `${values.newcomer} opens` }],
          rows: [
            pick('average', name('average'), theme.series.raw, upTo(average, early)),
            pick('without', name('without'), theme.context, upTo(without, early), { dash: 'short' }),
          ],
        },
        {
          ...absolute,
          keys: ['average'],
          layers: [line('average', theme.series.raw, average)],
          rows: [pick('average', name('average'), theme.series.raw, average)],
        },
        {
          ...axis,
          keys: ['change', 'truth'],
          layers: [line('truth', theme.truth, truth), line('change', theme.series.raw, naive)],
          spans: [{ from: world.baseline[0], to: world.baseline[1], label: 'Reference years' }],
          rows: [pick('change', name('change'), theme.series.raw, naive), pick('truth', name('truth'), theme.truth, truth)],
        },
      ],
    };
  });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}

/** Two stations in two climates, their normals taken away, and the average of everyone's anomalies. */
export async function swAnomaly(figure, { load }) {
  const world = await load('simpleworld');
  const axis = yearAxis(world);
  const pair = world.story.climate_pair;
  const { stations } = world;
  const first = pair[0].first_year;
  const months = pair[0].monthly.length;
  const xs = Array.from({ length: months }, (_, i) => first + (i + 0.5) / 12);
  const labels = xs.map((_, i) => `Month ${(i % 12) + 1}, year ${first + Math.floor(i / 12)}`);
  const readings = pair.map((each) => hundredths(each.monthly));
  const normals = pair.map((each) => xs.map((_, i) => each.normals[i % 12]));
  const apart = pair.map((each, s) => readings[s].map((value, i) => (isNumber(value) ? value - each.normals[i % 12] : null)));
  const yearly = pair.map((each) => hundredths(each.anomaly));
  const everyone = world.series.naive_anomaly;
  const truth = world.truth.land;
  const score = world.scores.naive_anomaly;
  const swing = (each) => Math.max(...each.normals) - Math.min(...each.normals);
  const fit = linearTrend(axis.xs, everyone);
  const firstStation = world.story.first_station.station;

  const values = {
    warm: stations.name[pair[0].station],
    cold: stations.name[pair[1].station],
    'warm-low': plain(Math.min(...pair[0].normals), 0),
    'warm-high': plain(Math.max(...pair[0].normals), 0),
    'cold-low': plain(Math.min(...pair[1].normals), 0),
    'cold-high': plain(Math.max(...pair[1].normals), 0),
    'cold-swing': plain(swing(pair[1]), 0),
    'reference-first': world.baseline[0],
    'reference-last': world.baseline[1],
    'anomaly-miss': plain(score.rmse, 2),
    'naive-miss': plain(world.scores.naive_absolute.rmse, 2),
    'anomaly-trend': signed(fit ? fit.perDecade * 10 : score.trend_c_per_century, 2),
    'true-trend': signed(score.true_trend_c_per_century, 2),
    'first-station': stations.name[firstStation],
    'first-closed': stations.closed[firstStation],
    unused: world.station_count - world.stations_used,
    used: world.stations_used,
    'least-years': world.min_baseline_years,
  };

  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    const [warm, cold] = theme.places;
    const monthsBase = { xs, labels, domain: [first, first + months / 12], pointNoun: 'month' };
    const largest = Math.ceil(Math.max(...apart.flat().filter(isNumber).map(Math.abs)));
    return {
      values,
      how: [null, 'tween', 'fade', 'fade'],
      models: [
        {
          ...monthsBase,
          format: (value) => plain(value, 1),
          keys: ['warm', 'cold', 'normal'],
          layers: [
            line('warm-normal', warm, normals[0], { thin: true, dash: 'short' }), line('cold-normal', cold, normals[1], { thin: true, dash: 'short' }),
            line('warm', warm, readings[0]), line('cold', cold, readings[1]),
          ],
          rows: [pick('warm', name('warm'), warm, readings[0]), pick('cold', name('cold'), cold, readings[1])],
        },
        {
          ...monthsBase,
          range: [-largest, largest],
          keys: ['warm', 'cold', 'normal'],
          layers: [
            line('warm-normal', warm, xs.map(() => 0), { thin: true, dash: 'short' }), line('cold-normal', cold, xs.map(() => 0), { thin: true, dash: 'short' }),
            line('warm', warm, apart[0]), line('cold', cold, apart[1]),
          ],
          rows: [pick('warm', name('warm'), warm, apart[0]), pick('cold', name('cold'), cold, apart[1])],
        },
        {
          ...axis,
          keys: ['warm', 'cold'],
          layers: [line('warm', warm, yearly[0]), line('cold', cold, yearly[1])],
          spans: [{ from: world.baseline[0], to: world.baseline[1], label: 'Reference years' }],
          rows: [pick('warm', name('warm'), warm, yearly[0]), pick('cold', name('cold'), cold, yearly[1])],
        },
        {
          ...axis,
          keys: ['everyone', 'truth'],
          layers: [line('truth', theme.truth, truth), line('everyone', theme.series.raw, everyone)],
          spans: [{ from: world.baseline[0], to: world.baseline[1], label: 'Reference years' }],
          rows: [pick('everyone', name('everyone'), theme.series.raw, everyone), pick('truth', name('truth'), theme.truth, truth)],
        },
      ],
    };
  });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}
