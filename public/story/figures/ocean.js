// Earth's sea-surface record with and without its corrections, for the end of
// the ocean chapter.

import { changeAlong, linearTrend, periodMeans } from '../../stats.js';
import { fill, keyName, plain, plainChart, readPalette, showKeys, yearsFrom } from '../stepper.js';

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** The real global sea-surface record, with and without its bias adjustments. */
export async function seaSurface(figure, { load }) {
  const data = await load('temperature');
  const chart = plainChart(figure, { shape: { ratio: 0.5, least: 250, most: 380 } });
  const years = yearsFrom(data.first_year, data.last_complete_year);
  const annual = (series) => periodMeans(data.monthly.ocean[series], years.length, ALL_MONTHS);
  const raw = annual('raw');
  const adjusted = annual('adjusted');
  const rise = (values) => changeAlong(linearTrend(years, values));
  fill(figure, {
    first: years[0],
    last: years[years.length - 1],
    'raw-rise': plain(rise(raw), 2),
    'adjusted-rise': plain(rise(adjusted), 2),
  });
  const section = figure.closest('section');
  const check = data.validation && data.validation.ocean && data.validation.ocean.all_boxes;
  if (section && check) fill(section, { 'icoads-rms': plain(check.rms, 2) });
  showKeys(figure, ['raw', 'adjusted']);
  const draw = () => {
    const theme = readPalette();
    chart.update({
      xs: years,
      labels: years.map(String),
      domain: [years[0], years[years.length - 1]],
      layers: [
        { id: 'raw', color: theme.series.raw, kind: 'annual', values: raw },
        { id: 'adjusted', color: theme.series.adjusted, kind: 'annual', values: adjusted },
      ],
      rows: [
        { id: 'raw', name: keyName(figure, 'raw'), color: theme.series.raw, values: raw },
        { id: 'adjusted', name: keyName(figure, 'adjusted'), color: theme.series.adjusted, values: adjusted },
      ],
    }, theme);
  };
  draw();
  return { redraw: draw };
}
