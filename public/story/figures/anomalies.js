// Chapter 2. Three stations in three climates: their readings, what is normal
// for each calendar month, and what is left when the normal is taken away.

import { isNumber, linearTrend } from '../../stats.js';
import { yearlyMeans } from '../estimate.js';
import {
  chartFigure, fill, keyName, plain, signed, whole, yearsFrom,
} from '../stepper.js';

const INITIALS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The ten years the monthly steps show.
const SHOWN = [2011, 2020];

export async function threeClimates(figure, { load }) {
  const story = await load('story');
  const stations = story.climates;
  const first = stations[0].first_year;
  const from = (SHOWN[0] - first) * 12;
  const count = (SHOWN[1] - SHOWN[0] + 1) * 12;
  const xs = Array.from({ length: count }, (_, i) => SHOWN[0] + (i + 0.5) / 12);
  const labels = xs.map((_, i) => `${INITIALS[i % 12]} ${SHOWN[0] + Math.floor(i / 12)}`);

  const degrees = (list) => list.map((value) => (isNumber(value) ? value / 100 : null));
  const readings = stations.map((station) => degrees(station.monthly));
  const anomalies = stations.map((station, s) => readings[s].map((value, i) => (isNumber(value) ? value - station.normals[i % 12] : null)));
  const shown = (list) => list.slice(from, from + count);
  const normals = stations.map((station) => xs.map((_, i) => station.normals[i % 12]));
  const zeros = xs.map(() => 0);

  const years = yearsFrom(first, first + Math.floor(readings[0].length / 12) - 1);
  const yearly = anomalies.map((list) => yearlyMeans(list, 10));
  const fits = yearly.map((values) => linearTrend(years, values));

  const all = shown(readings[0]).concat(shown(readings[1]), shown(readings[2])).filter(isNumber);
  const wide = [Math.min(...all), Math.max(...all)];
  const largest = (s) => Math.max(...shown(anomalies[s]).filter(isNumber).map(Math.abs));
  const swing = stations[0].normals;

  const values = {
    'yakutsk-swing': plain(Math.max(...swing) - Math.min(...swing), 0),
    'yakutsk-january': plain(swing[0], 0),
    'yakutsk-extreme': plain(largest(0), 0),
    'manaus-extreme': plain(largest(1), 0),
    'first-year': first,
  };
  fits.forEach((fit, s) => {
    values[`trend-s${s}`] = fit ? plain(fit.perDecade, 2) : '';
  });

  const build = (theme) => {
    const colours = theme.places;
    const names = stations.map((_, s) => keyName(figure, `s${s}`));
    const lines = (lists, more = {}) => lists.map((list, s) => ({ id: `s${s}`, color: colours[s], kind: 'annual', values: list, ...more }));
    const dashed = (lists) => lists.map((list, s) => ({ id: `n${s}`, color: colours[s], kind: 'annual', values: list, thin: true, dash: 'short' }));
    const rows = (lists) => lists.map((list, s) => ({ id: `s${s}`, name: names[s], color: colours[s], values: list }));
    const monthly = { xs, labels, domain: [SHOWN[0], SHOWN[1] + 1], pointNoun: 'month' };
    const keys = ['s0', 's1', 's2'];
    const absolute = { ...monthly, range: wide, format: (value) => plain(value), label: 'Monthly mean temperature at three stations.' };
    const anomaly = { ...monthly, format: (value) => signed(value, 1), label: 'Monthly anomalies at three stations.' };
    const stretched = shown(anomalies[0]).concat(shown(anomalies[1]), shown(anomalies[2])).filter(isNumber);
    const half = Math.ceil(Math.max(...stretched.map(Math.abs)));

    return {
      values,
      how: [null, 'fade', 'tween', 'fade', 'fade'],
      models: [
        { ...absolute, keys, layers: lines(readings.map(shown)), rows: rows(readings.map(shown)) },
        {
          ...absolute, keys: [...keys, 'normal'],
          layers: [...dashed(normals), ...lines(readings.map(shown))], rows: rows(readings.map(shown)),
        },
        {
          ...anomaly, range: wide, keys: [...keys, 'normal'],
          layers: [...dashed(normals.map(() => zeros)), ...lines(anomalies.map(shown))], rows: rows(anomalies.map(shown)),
        },
        { ...anomaly, range: [-half, half], keys, layers: lines(anomalies.map(shown)), rows: rows(anomalies.map(shown)) },
        {
          xs: years,
          labels: years.map(String),
          domain: [years[0], years[years.length - 1]],
          keys,
          label: 'Yearly anomalies at three stations, with fitted trends.',
          format: (value) => signed(value, 2),
          layers: [
            ...lines(yearly, { thin: true }),
            ...fits.map((fit, s) => ({ id: `t${s}`, color: colours[s], kind: 'trend', values: years.map((year) => (fit ? fit.at(year) : null)) })),
          ],
          rows: rows(yearly),
        },
      ],
    };
  };

  const made = chartFigure(figure, build, { shape: { ratio: 0.52, least: 260, most: 400 } });
  made.steps.redraw();

  // How many stations have normals at all, for the paragraph that counts the cost of the method.
  const section = figure.closest('section');
  load('stations').then((all) => {
    fill(section, {
      'stations-total': whole(all.count),
      'stations-usable': whole([...all.baseline].filter((flag) => flag === '1').length),
    });
  }).catch(() => {});
  return { redraw: made.steps.redraw };
}
