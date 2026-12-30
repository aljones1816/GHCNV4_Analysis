// Chapter 4. One station whose record shifts, found by comparing it with its
// neighbours. The arithmetic is in estimate.js; NOAA's own adjustment of the
// same station is shown beside the result.

import { difference, isNumber, linearTrend, mean } from '../../stats.js';
import { bestSplit, meanOfSeries, splitAt } from '../estimate.js';
import { chartFigure, fill, keyName, plain, signed, yearsFrom } from '../stepper.js';

// Where the marker starts: somewhere plainly wrong, so that there is something to find.
const FIRST_TRY = 1950;
const MARGIN = 5;

export async function breakFigure(figure, { load }) {
  const story = await load('story');
  const data = story.break;
  const years = yearsFrom(data.first_year, data.first_year + data.anomaly.length - 1);
  const station = data.anomaly;
  const neighbours = meanOfSeries(data.neighbours.map((each) => each.anomaly));
  const apart = difference(station, neighbours);
  const each = data.neighbours.map((neighbour) => difference(station, neighbour.anomaly));
  const best = bestSplit(apart, MARGIN);
  const breakYear = years[best.index];

  const slider = figure.querySelector('#break-year');
  const output = figure.querySelector('#break-year-value');
  const own = figure.querySelector('[data-role="own"]');
  const ownReadout = figure.querySelector('[data-role="own-readout"]');
  slider.min = years[MARGIN];
  slider.max = years[years.length - MARGIN];
  slider.value = Math.min(Number(slider.max), Math.max(Number(slider.min), FIRST_TRY));

  // The repair: every year before the break moved by the size of the step.
  const adjusted = station.map((value, i) => (isNumber(value) ? value + (i < best.index ? best.step : 0) : null));
  // NOAA's version of the same station: the recorded anomaly plus the difference between its two files.
  const noaa = station.map((value, i) => (isNumber(value) && isNumber(data.adjustment[i]) ? value + data.adjustment[i] : null));
  const noaaStep = mean(data.adjustment.slice(0, best.index)) - mean(data.adjustment.slice(best.index, best.index + 10));
  const perDecade = (values) => {
    const fit = linearTrend(years, values);
    return fit ? plain(fit.perDecade, 2) : '';
  };

  const fixed = {
    'neighbour-count': data.neighbours.length,
    'first-year': data.first_year,
    'station-trend': perDecade(station),
    'neighbour-trend': perDecade(neighbours),
    'break-year': breakYear,
    step: signed(best.step, 2),
    'adjusted-trend': perDecade(adjusted),
    'noaa-step': signed(noaaStep, 2),
    'best-scatter': plain(best.scatter, 2),
    'best-year': breakYear,
  };

  const build = (theme) => {
    const tryIndex = Number(slider.value) - years[0];
    const tried = splitAt(apart, tryIndex) || best;
    const base = { xs: years, labels: years.map(String), domain: [years[0], years[years.length - 1]] };
    const name = (key) => keyName(figure, key);
    const present = apart.filter(isNumber).concat(...each.map((list) => list.filter(isNumber)));
    const half = Math.ceil(Math.max(...present.map(Math.abs)) * 2) / 2;
    const gap = { ...base, range: [-half, half], format: (value) => signed(value, 2) };
    const line = (id, color, values, more = {}) => ({ id, color, kind: 'annual', values, ...more });
    const levels = years.map((_, i) => (i < tryIndex ? tried.before : tried.after));

    return {
      values: {
        ...fixed,
        'try-year': years[tryIndex],
        'try-step': signed(tried.step, 2),
        'try-scatter': plain(tried.scatter, 2),
      },
      how: [null, 'fade', 'fade', 'fade', 'fade'],
      models: [
        {
          ...base,
          keys: ['station', 'neighbours'],
          label: 'Yearly anomalies at the station and the average of its neighbours.',
          layers: [line('neighbours', theme.secondary, neighbours, { thin: true }), line('station', theme.series.raw, station)],
          rows: [
            { id: 'station', name: name('station'), color: theme.series.raw, values: station },
            { id: 'neighbours', name: name('neighbours'), color: theme.secondary, values: neighbours },
          ],
        },
        {
          ...gap,
          keys: ['difference'],
          label: 'The station minus the average of its neighbours.',
          layers: [line('difference', theme.series.raw, apart)],
          rows: [{ id: 'difference', name: name('difference'), color: theme.series.raw, values: apart }],
        },
        {
          ...gap,
          keys: ['each', 'difference'],
          label: 'The station minus each neighbour in turn.',
          layers: [
            ...each.map((list, i) => line(`each${i}`, theme.context, list, { faded: true })),
            line('difference', theme.series.raw, apart),
          ],
          rows: [{ id: 'difference', name: name('difference'), color: theme.series.raw, values: apart }],
        },
        {
          ...gap,
          keys: ['difference', 'levels'],
          label: 'The station minus its neighbours, with its average on each side of a chosen year.',
          layers: [
            line('difference', theme.series.raw, apart, { thin: true }),
            line('levels', theme.mark, levels, { dash: 'short' }),
          ],
          events: [{ at: years[tryIndex] - 0.5, label: String(years[tryIndex]) }],
          rows: [
            { id: 'difference', name: name('difference'), color: theme.series.raw, values: apart },
            { id: 'levels', name: name('levels'), color: theme.mark, values: levels, dash: 'short' },
          ],
        },
        {
          ...base,
          keys: ['station', 'neighbours', 'adjusted', 'noaa'],
          label: 'The station as recorded, with its earlier years shifted, and as NOAA adjusts it.',
          layers: [
            line('neighbours', theme.secondary, neighbours, { thin: true }),
            line('station', theme.series.raw, station, { thin: true }),
            line('noaa', theme.series.adjusted, noaa, { thin: true, dash: 'dot' }),
            line('adjusted', theme.series.adjusted, adjusted),
          ],
          events: [{ at: breakYear - 0.5, label: String(breakYear) }],
          rows: [
            { id: 'station', name: name('station'), color: theme.series.raw, values: station },
            { id: 'adjusted', name: name('adjusted'), color: theme.series.adjusted, values: adjusted },
            { id: 'noaa', name: name('noaa'), color: theme.series.adjusted, values: noaa, dash: 'long' },
            { id: 'neighbours', name: name('neighbours'), color: theme.secondary, values: neighbours },
          ],
        },
      ],
    };
  };

  const made = chartFigure(figure, build, { shape: { ratio: 0.5, least: 250, most: 380 } });
  made.after((index) => {
    own.hidden = index !== 3;
    ownReadout.hidden = index !== 3;
    output.textContent = slider.value;
  });
  slider.addEventListener('input', () => made.steps.redraw());
  fill(figure, fixed);
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}
