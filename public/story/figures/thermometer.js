// One real station: a year of daily readings turned into twelve monthly means.

import { svgElement } from '../../chart.js';
import { isNumber, niceTicks } from '../../stats.js';
import { axes, createPlot, pathThrough } from '../plot.js';
import { crossFade, fill, plain, readPalette, showKeys, stepper } from '../stepper.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_PLURAL = ['Januaries', 'Februaries', 'Marches', 'Aprils', 'Mays', 'Junes', 'Julys', 'Augusts', 'Septembers', 'Octobers', 'Novembers', 'Decembers'];
const INITIALS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// The month the second caption works through.
const WORKED_MONTH = 6;

export async function yearOfReadings(figure, { load }) {
  const [daily, story] = await Promise.all([load('daily-example'), load('story')]);
  const stage = figure.querySelector('.stage');
  const plot = createPlot(stage, { label: figure.dataset.label, shape: { ratio: 0.5, least: 250, most: 400 } });

  // Every day of the year in order, with the day it starts each month on.
  const days = [];
  const starts = [];
  daily.monthly.forEach((month, m) => {
    starts.push(days.length);
    for (let d = 0; d < month.days; d++) days.push({ month: m, day: d + 1, high: daily.high[m][d], low: daily.low[m][d] });
  });
  const measured = days.filter((day) => isNumber(day.high) && isNumber(day.low));
  const hottest = measured.reduce((a, b) => (b.high > a.high ? b : a));
  const coldest = measured.reduce((a, b) => (b.low < a.low ? b : a));
  const dayName = (day) => `${day.day} ${MONTHS[day.month]}`;

  // The same twelve months as NOAA's monthly archive has them, to check the arithmetic.
  const archive = story.thermometer;
  const offset = (daily.year - archive.first_year) * 12;
  const gaps = daily.monthly.map((month, m) => {
    const published = archive.monthly[offset + m];
    return isNumber(published) ? Math.abs(month.mean - published / 100) : null;
  }).filter(isNumber);
  const worked = daily.monthly[WORKED_MONTH];

  fill(figure, {
    year: daily.year,
    hottest: plain(hottest.high),
    'hottest-day': dayName(hottest),
    coldest: plain(coldest.low),
    'coldest-day': dayName(coldest),
    'month-name': MONTHS[WORKED_MONTH],
    'month-days': worked.days,
    'month-mean': plain(worked.mean),
    agreement: gaps.length ? plain(Math.max(0.01, Math.max(...gaps)), 2) : '',
  });

  const KEYS = [['range'], ['range', 'mean'], ['mean']];
  let state = 0;

  const draw = (svg, size) => {
    const theme = readPalette();
    const low = Math.min(...measured.map((day) => day.low));
    const high = Math.max(...measured.map((day) => day.high));
    const { ticks } = niceTicks(low - 1, high + 1, 6);
    const scales = axes(svg, size, {
      x: {
        domain: [0, days.length],
        ticks: starts.map((start, m) => ({ at: start + daily.monthly[m].days / 2, text: size.width < 520 ? INITIALS[m][0] : INITIALS[m], mark: false })),
      },
      y: { domain: [ticks[0], ticks[ticks.length - 1]], ticks, zero: false, format: (tick) => `${tick}`.replace('-', '\u2212') },
    }, theme);
    const { x, y } = scales;
    for (const start of starts.slice(1)) {
      svgElement('line', { x1: x(start), x2: x(start), y1: scales.plot.bottom, y2: scales.plot.bottom + 4, stroke: theme.axis, 'stroke-width': 1 }, svg);
    }

    // One bar a day, from the low to the high.
    const width = Math.max(1, (x(1) - x(0)) * 0.72);
    const bars = svgElement('g', { fill: theme.sequence[1], opacity: state === 2 ? 0.22 : 1 }, svg);
    days.forEach((day, i) => {
      if (!isNumber(day.high) || !isNumber(day.low)) return;
      svgElement('rect', { x: x(i + 0.5) - width / 2, y: y(day.high), width, height: Math.max(1, y(day.low) - y(day.high)) }, bars);
    });

    if (state === 0) return;
    const colour = theme.series.raw;
    if (state === 1) {
      // Each month's mean as a level across its days; the worked month also shows its mean high and low.
      daily.monthly.forEach((month, m) => {
        const from = x(starts[m]);
        const to = x(starts[m] + month.days);
        svgElement('line', { x1: from, x2: to, y1: y(month.mean), y2: y(month.mean), stroke: colour, 'stroke-width': m === WORKED_MONTH ? 3 : 2 }, svg);
        if (m !== WORKED_MONTH) return;
        for (const level of [month.high, month.low]) {
          svgElement('line', { x1: from, x2: to, y1: y(level), y2: y(level), stroke: theme.ink, 'stroke-width': 1, 'stroke-dasharray': '3 3' }, svg);
        }
      });
    } else {
      const points = daily.monthly.map((month, m) => [x(starts[m] + month.days / 2), y(month.mean)]);
      svgElement('path', { d: pathThrough(points), fill: 'none', stroke: colour, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
      for (const [cx, cy] of points) svgElement('circle', { cx, cy, r: 4, fill: colour, stroke: theme.page, 'stroke-width': 2 }, svg);
    }
  };

  const steps = stepper(figure, (index, from) => {
    const change = () => {
      state = index;
      showKeys(figure, KEYS[index]);
      plot.show(draw);
    };
    if (from === null) change();
    else crossFade(stage, change);
  });
  steps.redraw();
  return { redraw: steps.redraw };
}
