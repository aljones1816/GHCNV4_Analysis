// Chapters 6 and 7 of Simple World: the sea and the ships that measured it,
// then the finished record beside the true one, method by method, and the
// same test on other worlds.

import { difference, isNumber } from '../../stats.js';
import {
  chartFigure, fill, keyName, plain, plainChart, signed, when, whole,
} from '../stepper.js';
import {
  line, paintWorld, pick, worldMap, worldPalette, yearAxis, yearControl,
} from './world.js';
import { bars } from './faults.js';

/** Where the sea had been measured by a chosen year: shipping lanes first, then buoys. */
export async function swSea(figure, { load }) {
  const world = await load('simpleworld');
  const { map } = worldMap(figure);
  const sea = world.story.ocean;
  const boxes = sea.boxes;
  const size = world.grid.fine;

  const draw = (year) => {
    const theme = worldPalette();
    map.show((tools) => {
      const { ctx } = tools;
      paintWorld(tools, world, theme, { names: false, lines: false });
      ctx.save();
      tools.clip();
      boxes.lat.forEach((lat, i) => {
        if (boxes.first_year[i] > year) return;
        const [x0, y0] = tools.place(boxes.lon[i] - size / 2, lat + size / 2);
        const [x1, y1] = tools.place(boxes.lon[i] + size / 2, lat - size / 2);
        ctx.fillStyle = boxes.lane[i] ? theme.series.raw : theme.series.published;
        ctx.globalAlpha = boxes.lane[i] ? 0.85 : 0.5;
        ctx.fillRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
      });
      ctx.restore();
      ctx.globalAlpha = 1;
      tools.frame(theme.coast, 1);
    });
    const readings = ['bucket', 'intake', 'buoy'].map((method) => sea.readings[method][year - 1]);
    const total = readings.reduce((sum, count) => sum + count, 0) || 1;
    fill(figure, {
      year,
      covered: `${sea.covered_percent[year - 1].toFixed(sea.covered_percent[year - 1] < 10 ? 1 : 0)}%`,
      bucket: `${Math.round((100 * readings[0]) / total)}%`,
      intake: `${Math.round((100 * readings[1]) / total)}%`,
      buoy: `${Math.round((100 * readings[2]) / total)}%`,
    });
  };
  const control = yearControl(figure, { first: 1, last: world.years, start: 60, show: draw });
  return { redraw: control.redraw };
}

/** The sea as the fleet recorded it, how the fleet's instruments changed, and the record with their offsets removed. */
export async function swFleet(figure, { load }) {
  const world = await load('simpleworld');
  const axis = yearAxis(world);
  const sea = world.story.ocean;
  const raw = world.series.ocean_raw;
  const corrected = world.series.ocean_corrected;
  const truth = world.truth.ocean;
  const share = (method) => axis.xs.map((_, i) => {
    const total = sea.readings.bucket[i] + sea.readings.intake[i] + sea.readings.buoy[i];
    return total ? (100 * sea.readings[method][i]) / total : null;
  });
  const shares = { bucket: share('bucket'), intake: share('intake'), buoy: share('buoy') };
  const values = {
    'raw-trend': signed(world.scores.ocean_raw.trend_c_per_century, 2),
    'true-trend': signed(world.scores.ocean_raw.true_trend_c_per_century, 2),
    'corrected-trend': signed(world.scores.ocean_corrected.trend_c_per_century, 2),
    'raw-miss': plain(world.scores.ocean_raw.rmse, 2),
    'corrected-miss': plain(world.scores.ocean_corrected.rmse, 2),
    'bucket-estimate': signed(sea.bias_estimated_c.bucket, 2),
    'bucket-true': signed(sea.bias_true_c.bucket, 2),
    'intake-estimate': signed(sea.bias_estimated_c.intake, 2),
    'intake-true': signed(sea.bias_true_c.intake, 2),
    'bucket-pairs': whole(sea.bias_pairs.bucket_intake),
    'intake-pairs': whole(sea.bias_pairs.intake_buoy),
  };

  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    const percent = (value) => `${Math.round(value)}%`;
    return {
      values,
      how: [null, 'fade', 'fade'],
      models: [
        {
          ...axis,
          keys: ['raw', 'truth'],
          layers: [line('truth', theme.truth, truth), line('raw', theme.series.raw, raw)],
          rows: [pick('raw', name('raw'), theme.series.raw, raw), pick('truth', name('truth'), theme.truth, truth)],
        },
        {
          ...axis,
          range: [0, 100],
          format: percent,
          tickFormat: percent,
          keys: ['bucket', 'intake', 'buoy'],
          layers: [
            line('bucket', theme.places[0], shares.bucket), line('intake', theme.places[1], shares.intake, { dash: 'short' }),
            line('buoy', theme.places[2], shares.buoy, { dash: 'long' }),
          ],
          rows: [
            pick('bucket', name('bucket'), theme.places[0], shares.bucket), pick('intake', name('intake'), theme.places[1], shares.intake, { dash: 'short' }),
            pick('buoy', name('buoy'), theme.places[2], shares.buoy, { dash: 'long' }),
          ],
        },
        {
          ...axis,
          keys: ['raw', 'corrected', 'truth'],
          layers: [line('raw', theme.series.raw, raw, { thin: true }), line('truth', theme.truth, truth), line('corrected', theme.series.adjusted, corrected)],
          rows: [
            pick('corrected', name('corrected'), theme.series.adjusted, corrected),
            pick('truth', name('truth'), theme.truth, truth),
            pick('raw', name('raw'), theme.series.raw, raw),
          ],
        },
      ],
    };
  });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}

/** The finished record, then the true one, then the gap between them. */
export async function swAnswer(figure, { load }) {
  const world = await load('simpleworld');
  const axis = yearAxis(world);
  const record = world.series.planet_filled;
  const truth = world.truth.planet;
  const miss = difference(record, truth);
  const score = world.scores.planet_filled;
  const thirds = score.rmse_by_third;
  const values = {
    'first-year': score.first_year,
    miss: plain(score.rmse, 2),
    trend: signed(score.trend_c_per_century, 2),
    'true-trend': signed(score.true_trend_c_per_century, 2),
    'early-miss': plain(thirds[0], 2),
    'middle-miss': plain(thirds[1], 2),
    'late-miss': plain(thirds[2], 2),
  };

  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    return {
      values,
      how: [null, 'fade', 'fade'],
      models: [
        {
          ...axis,
          keys: ['record'],
          layers: [line('record', theme.series.adjusted, record)],
          rows: [pick('record', name('record'), theme.series.adjusted, record)],
        },
        {
          ...axis,
          keys: ['record', 'truth'],
          layers: [line('truth', theme.truth, truth), line('record', theme.series.adjusted, record)],
          rows: [pick('record', name('record'), theme.series.adjusted, record), pick('truth', name('truth'), theme.truth, truth)],
        },
        {
          ...axis,
          symmetric: true,
          minHalfRange: 0.5,
          keys: ['miss'],
          layers: [line('miss', theme.series.adjusted, miss)],
          rows: [pick('miss', name('miss'), theme.series.adjusted, miss)],
        },
      ],
    };
  });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}

/** Each method's distance from the truth. The table is in the page; this fills its numbers and bars. */
export async function swLadder(figure, { load }) {
  const world = await load('simpleworld');
  const values = {};
  const shares = {};
  // Each record over the years that every record of the same surface has, so that the rows can be compared.
  const common = Object.entries(world.scores).map(([id, score]) => [id, score.common]);
  const longest = Math.max(...common.map(([, score]) => score.rmse));
  for (const [id, score] of common) {
    values[`${id}-miss`] = plain(score.rmse, 2);
    values[`${id}-trend`] = signed(score.trend_c_per_century, 2);
    values[`${id}-true`] = signed(score.true_trend_c_per_century, 2);
    shares[id] = score.rmse / longest;
  }
  values['land-first'] = world.scores.land_filled.common.first_year;
  values['ocean-first'] = world.scores.ocean_corrected.common.first_year;
  fill(figure, values);
  bars(figure, shares);
  return null;
}

/** The same reconstruction run on a different world: its record beside its truth. */
export async function swScenarios(figure, { load }) {
  const world = await load('simpleworld');
  const axis = yearAxis(world);
  const chart = plainChart(figure);
  const buttons = [...figure.querySelectorAll('[data-scenario]')];
  let current = buttons.find((button) => button.getAttribute('aria-pressed') === 'true')?.dataset.scenario || 'flat';

  const draw = () => {
    const theme = worldPalette();
    const scenario = world.scenarios[current];
    const record = scenario.series.planet_filled;
    const truth = scenario.truth.planet;
    const score = scenario.scores.planet_filled;
    buttons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.scenario === current)));
    when(figure, 'scenario', current);
    const all = Object.values(world.scenarios).flatMap((each) => each.series.planet_filled.concat(each.truth.planet)).filter(isNumber);
    chart.update({
      ...axis,
      range: [Math.floor(Math.min(...all)), Math.ceil(Math.max(...all))],
      layers: [line('truth', theme.truth, truth), line('record', theme.series.adjusted, record)],
      rows: [pick('record', keyName(figure, 'record'), theme.series.adjusted, record), pick('truth', keyName(figure, 'truth'), theme.truth, truth)],
    }, theme);
    fill(figure, {
      miss: plain(score.rmse, 2),
      trend: signed(score.trend_c_per_century, 2),
      'true-trend': signed(score.true_trend_c_per_century, 2),
      stations: scenario.stations_used,
    });
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      current = button.dataset.scenario;
      draw();
    });
  }
  draw();
  return { redraw: draw };
}
