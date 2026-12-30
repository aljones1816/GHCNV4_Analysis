// Checks of the page's arithmetic. Run with: node --test tests/*.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  difference, linearTrend, movingAverage, periodMeans, rebaselineMonthly, roundsApart, yearToDate,
} from '../public/stats.js';

const close = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);

// Ten years of months from January 2000: a seasonal cycle plus 0.1 a year.
const FIRST = 2000;
const monthly = Array.from({ length: 120 }, (_, i) => 10 * Math.sin((i % 12) / 2) + 0.1 * Math.floor(i / 12));

test('rebaselining removes the seasonal cycle month by month', () => {
  const based = rebaselineMonthly(monthly, FIRST, [2000, 2004]);
  // Each calendar month averages zero over the baseline years, which centre on 2002.
  based.forEach((value, i) => close(value, 0.1 * (Math.floor(i / 12) - 2)));
});

test('missing months stay missing', () => {
  const gappy = monthly.slice();
  gappy[30] = null;
  assert.equal(rebaselineMonthly(gappy, FIRST, [2000, 2004])[30], null);
});

test('a calendar-year average needs all twelve months', () => {
  const gappy = monthly.map((value, i) => (i === 17 ? null : value - 10 * Math.sin((i % 12) / 2)));
  const annual = periodMeans(gappy, 10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  close(annual[0], 0);
  assert.equal(annual[1], null);
  close(annual[9], 0.9);
});

test('winter takes December from the year before', () => {
  const flat = Array.from({ length: 36 }, (_, i) => i);
  const winter = periodMeans(flat, 3, [12, 1, 2], [12]);
  assert.equal(winter[0], null);
  close(winter[1], (11 + 12 + 13) / 3);
  close(winter[2], (23 + 24 + 25) / 3);
});

test('trend and its interval', () => {
  const years = Array.from({ length: 50 }, (_, i) => 1970 + i);
  const exact = linearTrend(years, years.map((year) => 0.02 * (year - 1970) + 1));
  close(exact.perDecade, 0.2);
  close(exact.interval, 0, 1e-6);

  // Alternating noise has no positive autocorrelation, so the interval is the plain two standard errors.
  const noisy = years.map((year, i) => 0.02 * (year - 1970) + (i % 2 ? 0.1 : -0.1));
  const fit = linearTrend(years, noisy);
  const sxx = years.reduce((sum, year) => sum + (year - 1994.5) ** 2, 0);
  const residuals = years.map((year, i) => noisy[i] - fit.at(year));
  const standardError = Math.sqrt(residuals.reduce((sum, r) => sum + r * r, 0) / 48 / sxx);
  close(fit.interval, 2 * standardError * 10, 1e-9);

  // A slow wave makes neighbouring years alike, which has to widen the interval.
  const wavy = years.map((year, i) => 0.02 * (year - 1970) + 0.1 * Math.sin(i / 4));
  const wavyFit = linearTrend(years, wavy);
  const wavyResiduals = years.map((year, i) => wavy[i] - wavyFit.at(year));
  const plain = 2 * Math.sqrt(wavyResiduals.reduce((sum, r) => sum + r * r, 0) / 48 / sxx) * 10;
  assert.ok(wavyFit.interval > 2 * plain);
});

test('an even smoothing window is centred with half-weight ends', () => {
  assert.deepEqual(movingAverage([1, 2, 3, 4, 5, 6], 4), [null, null, 3, 4, null, null]);
  assert.deepEqual(movingAverage([1, 2, 6], 3), [null, 3, null]);
});

test('year to date compares like months with like', () => {
  // Three full years then four months of a fourth.
  const values = [
    ...Array(12).fill(1), ...Array(4).fill(3), ...Array(8).fill(0), ...Array(12).fill(2), ...Array(4).fill(2.5),
  ];
  const soFar = yearToDate(values, FIRST, 2003);
  assert.equal(soFar.months, 4);
  close(soFar.mean, 2.5);
  assert.equal(soFar.rank, 2);
  assert.equal(soFar.of, 4);
  close(soFar.previous, 2);
  assert.deepEqual(soFar.record, { year: 2001, value: 3 });
  assert.equal(yearToDate(values, FIRST, 2004), null);
});

test('a difference is flagged when rounding it disagrees with its rounded parts', () => {
  // 1.292 - 1.455 = -0.163: printed as 1.46, 1.29 and -0.16, where 1.29 - 1.46 would be -0.17.
  assert.equal(roundsApart(1.455, 1.292), true);
  // 1.200 - 1.044 = 0.156: printed as 1.04, 1.20 and 0.16, which agree.
  assert.equal(roundsApart(1.0445, 1.2004), false);
  assert.equal(roundsApart(1.5, 1.75), false);
  // Signs do not matter, and nor does the order of the two.
  assert.equal(roundsApart(-1.455, -1.292), true);
  assert.equal(roundsApart(1.292, 1.455), true);
  // At one decimal the same pair agrees: 1.5, 1.3 and -0.2.
  assert.equal(roundsApart(1.455, 1.292, 1), false);
  assert.equal(roundsApart(null, 1.2), false);
});
