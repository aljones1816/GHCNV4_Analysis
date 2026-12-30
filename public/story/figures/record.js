// Chapter 8. The record, put together a piece at a time and then set beside
// two published records.

import { changeAlong, correlation, isNumber, linearTrend, periodMeans } from '../../stats.js';
import { chartFigure, keyName, plain, yearsFrom } from '../stepper.js';

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
// The recent period the last step compares: long enough for a trend, and the years in which coverage differs least.
const RECENT = 1980;

export async function record(figure, { load }) {
  const [data, story] = await Promise.all([load('temperature'), load('story')]);
  const years = yearsFrom(data.first_year, data.last_complete_year);
  const annual = (region, series) => periodMeans(data.monthly[region][series], years.length, ALL_MONTHS);
  const land = annual('global', 'adjusted');
  const ocean = annual('ocean', 'adjusted');
  const combined = annual('combined', 'adjusted');
  const raw = annual('combined', 'raw');
  const hadcrut = annual('combined', 'crutem');
  const giss = annual('combined', 'giss');

  // What estimating the empty boxes changes, worked out by the pipeline on
  // yearly box values (story_data.gap_fill) and added to the record here.
  const gaps = story.gap_fill;
  const filled = combined.map((value, i) => {
    const at = years[i] - gaps.first_year;
    const change = isNumber(gaps.filled[at]) && isNumber(gaps.plain[at]) ? gaps.filled[at] - gaps.plain[at] : null;
    return isNumber(value) && change !== null ? value + change : null;
  });

  const rise = (values, from = years[0]) => {
    const start = from - years[0];
    return changeAlong(linearTrend(years.slice(start), values.slice(start)));
  };
  const lastShared = years[Math.min(...[hadcrut, giss].map((values) => values.reduce((last, value, i) => (isNumber(value) ? i : last), 0)))];
  const agreement = Math.min(correlation(combined, hadcrut), correlation(combined, giss));
  const two = (value) => plain(value, 2);
  const values = {
    first: years[0],
    last: years[years.length - 1],
    'land-rise': two(rise(land)),
    'ocean-rise': two(rise(ocean)),
    'combined-rise': two(rise(combined)),
    'raw-rise': two(rise(raw)),
    // The difference of the two figures as printed, so that the caption's arithmetic adds up.
    'adjustment-effect': two(Math.abs(Number(rise(raw).toFixed(2)) - Number(rise(combined).toFixed(2)))),
    'last-shared': lastShared,
    'hadcrut-rise': two(rise(hadcrut)),
    'giss-rise': two(rise(giss)),
    agreement: (Math.floor(agreement * 100) / 100).toFixed(2),
    recent: RECENT,
    'recent-plain': two(rise(combined, RECENT)),
    'recent-filled': two(rise(filled, RECENT)),
    'recent-hadcrut': two(rise(hadcrut, RECENT)),
    'recent-giss': two(rise(giss, RECENT)),
  };

  const updated = document.getElementById('updated');
  if (updated && data.updated) {
    const date = new Date(`${data.updated}T00:00:00Z`);
    updated.textContent = `Data last updated ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}.`;
  }

  const build = (theme) => {
    const base = { xs: years, labels: years.map(String), domain: [years[0], years[years.length - 1]] };
    const everything = [land, ocean, combined, raw, hadcrut, giss, filled].flat().filter(isNumber);
    const range = [Math.min(...everything) - 0.05, Math.max(...everything) + 0.05];
    const name = (key) => keyName(figure, key);
    const styles = {
      land: { color: theme.series.adjusted, thin: true },
      ocean: { color: theme.series.adjusted, thin: true, dash: 'short' },
      combined: { color: theme.series.adjusted },
      raw: { color: theme.series.raw, thin: true },
      filled: { color: theme.estimate, dash: 'short' },
      hadcrut: { color: theme.series.giss, thin: true, dash: 'long' },
      giss: { color: theme.series.giss, thin: true },
    };
    const lists = { land, ocean, combined, raw, filled, hadcrut, giss };
    const model = (keys, label, quiet = []) => ({
      ...base,
      range,
      keys,
      label,
      layers: keys.map((key) => ({ id: key, kind: 'annual', values: lists[key], ...styles[key], ...(quiet.includes(key) ? { faded: true, thin: true, dash: undefined } : {}) })),
      rows: keys.map((key) => ({ id: key, name: name(key), color: styles[key].color, values: lists[key], dash: styles[key].dash })),
    });
    return {
      values,
      how: [null, 'fade', 'fade', 'fade', 'fade', 'fade'],
      models: [
        model(['land'], 'SimpleTemp’s land record.'),
        model(['land', 'ocean'], 'SimpleTemp’s land record and the sea-surface record.'),
        model(['land', 'ocean', 'combined'], 'Land, ocean and the two combined.', ['land', 'ocean']),
        model(['combined', 'raw'], 'The combined record with and without corrections.'),
        model(['combined', 'hadcrut', 'giss'], 'SimpleTemp’s combined record beside HadCRUT5 and GISTEMP.'),
        model(['combined', 'filled', 'hadcrut', 'giss'], 'The combined record with empty boxes estimated, beside HadCRUT5 and GISTEMP.'),
      ],
    };
  };

  const made = chartFigure(figure, build, { shape: { ratio: 0.52, least: 270, most: 430 } });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}
