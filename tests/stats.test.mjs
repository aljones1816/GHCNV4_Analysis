// Checks of the page's arithmetic. Run with: node --test tests/*.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BASELINE, anomaliesFrom, averageAcross, boxAverages, boxShape, jumpAt, knownRegion, monthlyReadings, movedStation,
  regionEstimates, removeJump, STATIONS, yearlyRecords,
} from '../public/explain-data.js';
import { beforeRounding } from '../public/chart.js';
import {
  difference, digitsThatAgree, linearTrend, movingAverage, periodMeans, rebaselineMonthly, roundsApart, yearToDate,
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

// The examples on the "How it works" tab. They are invented, but each has to
// show what the words beside it say it shows.

test('an invented anomaly is the reading minus what is usual', () => {
  const record = monthlyReadings(STATIONS[0], 5);
  assert.equal(record.readings.length, 60);
  record.anomalies.forEach((anomaly, i) => close(anomaly, record.readings[i] - record.usual[i], 1e-9));
  // The same weather on every visit.
  assert.deepEqual(monthlyReadings(STATIONS[0], 5), record);
});

test('stations in hot squares give the wrong temperature but nearly the right change', () => {
  const region = knownRegion();
  const all = region.squares.map((_, index) => index);
  region.squares.forEach((square) => close(square.reading - square.usual, square.anomaly, 1e-9));

  // The words beside the example state the truth, so it has to be exact.
  const { truth } = regionEstimates(region, all);
  close(truth.usual, 15);
  close(truth.anomaly, 1);
  close(truth.reading, 16);

  // With a station on every square both averages are the truth.
  const everywhere = regionEstimates(region, all);
  close(everywhere.reading, 16);
  close(everywhere.anomaly, 1);

  const hottest = [...all].sort((a, b) => region.squares[b].usual - region.squares[a].usual).slice(0, 8);
  const hot = regionEstimates(region, hottest);
  assert.ok(hot.reading - truth.reading > 5);
  assert.ok(Math.abs(hot.anomaly - truth.anomaly) < 0.2);

  assert.equal(regionEstimates(region, []).reading, null);
});

test('the lesson quotes the right numbers for its eight stations', () => {
  const region = knownRegion();
  const all = region.squares.map((_, index) => index);
  const hottestFirst = [...all].sort((a, b) => region.squares[b].usual - region.squares[a].usual);
  const hot = regionEstimates(region, hottestFirst.slice(0, 8));
  const cold = regionEstimates(region, hottestFirst.slice(-8));
  assert.equal(hot.reading.toFixed(1), '23.3');
  assert.equal(hot.anomaly.toFixed(2), '0.85');
  assert.equal(cold.reading.toFixed(1), '8.1');
  assert.equal(cold.anomaly.toFixed(2), '1.17');

  // "No more than about 0.2 °C": the worst eight stations a reader can pick, either way.
  const byChange = [...all].sort((a, b) => region.squares[b].anomaly - region.squares[a].anomaly);
  const highest = regionEstimates(region, byChange.slice(0, 8)).anomaly - 1;
  const lowest = regionEstimates(region, byChange.slice(-8)).anomaly - 1;
  assert.ok(highest > 0.15 && highest < 0.22, `highest ${highest}`);
  assert.ok(lowest < -0.15 && lowest > -0.22, `lowest ${lowest}`);
});

test('losing a station moves the average of the readings but not of the anomalies', () => {
  const years = Array.from({ length: 71 }, (_, i) => 1950 + i);
  const records = yearlyRecords(1950, 2020, 0.2);
  const rise = (values) => {
    const fit = linearTrend(years, values);
    return (fit.perDecade * (fit.lastYear - fit.firstYear)) / 10;
  };
  const anomalies = (lists) => averageAcross(lists.map((values) => anomaliesFrom(years, values, BASELINE)));
  const everyStation = rise(anomalies(records));
  close(everyStation, 1.4, 0.15);

  // The coldest station stops reporting in 1990.
  const withGap = records.map((values, i) => (i === 0 ? values.map((value, j) => (years[j] < 1990 ? value : null)) : values));
  assert.ok(rise(averageAcross(withGap)) > 5);
  close(rise(anomalies(withGap)), everyStation, 0.05);
});

test('a crowded box counts once', () => {
  // The lesson's own boxes: one station each, then eleven more in the first.
  const changes = [2, 1, 0.6, 0.4];
  const filled = (stations) => boxAverages(changes.map((change, i) => ({ change, stations: stations[i] })));
  close(filled([1, 1, 1, 1]).everyStation, 1);
  assert.equal(filled([12, 1, 1, 1]).everyStation.toFixed(2), '1.73');
  close(filled([12, 1, 1, 1]).everyBox, 1);

  const boxes = [{ change: 2, stations: 12 }, { change: 1, stations: 3 }, { change: 0.6, stations: 1 }, { change: 0.4, stations: 1 }];
  close(boxAverages(boxes).everyStation, 28 / 17);
  close(boxAverages(boxes).everyBox, 1);
  // A box with no stations is left out of both.
  boxes[3].stations = 0;
  close(boxAverages(boxes).everyStation, 27.6 / 16);
  close(boxAverages(boxes).everyBox, 1.2);
  assert.deepEqual(boxAverages([{ change: 2, stations: 0 }]), { everyStation: null, everyBox: null });
});

test('a box narrows with the cosine of its latitude', () => {
  close(boxShape(2.5).weight, 1);
  close(boxShape(62.5).weight, Math.cos((62.5 * Math.PI) / 180) / Math.cos((2.5 * Math.PI) / 180));
  close(boxShape(-62.5).weight, boxShape(62.5).weight);
  close(boxShape(60).widthKm, boxShape(0).widthKm / 2, 1e-6);
  close(boxShape(0).heightKm, 555.975);
});

test('a jump is measured against the neighbours and taken out', () => {
  const steady = [1, 1, 1, 1, 0.2, 0.2, 0.2];
  close(jumpAt(steady, 4), -0.8);
  removeJump(steady, 4, -0.8).forEach((value) => close(value, 0.2));

  // With weather on top, the measured jump is close to the true one, and the correction restores the trend.
  const { years, neighbours, station } = movedStation(1950, 2020, 0.2, 1982, -0.8);
  const index = 1982 - 1950;
  const measured = jumpAt(difference(station, neighbours), index);
  close(measured, -0.8, 0.1);
  const trend = (values) => linearTrend(years, values).perDecade;
  assert.ok(trend(neighbours) - trend(station) > 0.1);
  close(trend(removeJump(station, index, measured)), trend(neighbours), 0.03);
});

/* ---------- Rounded figures and the difference quoted beside them ---------- */

test('rounded figures that do not subtract to the rounded difference are noticed', () => {
  // 1.455 and 1.292 show as 1.46 and 1.29, which are 0.17 apart; the difference itself shows as 0.16.
  assert.equal(roundsApart(1.4553, 1.2921), true);
  // 1.54 and 1.78 are 0.24 apart before and after rounding.
  assert.equal(roundsApart(1.5401, 1.7799), false);
  // Figures that are missing cannot disagree.
  assert.equal(roundsApart(null, 1.2), false);
  assert.equal(roundsApart(1.2, undefined), false);
});

test('the note uses the fewest extra digits at which the subtraction holds', () => {
  assert.equal(digitsThatAgree(1.4553, 1.2921), 3);
  // At three places 0.1235 - 0.1005 would read 0.124 - 0.101 = 0.023, which still does not subtract; four places do.
  assert.equal(roundsApart(0.10049, 0.12351, 3), true);
  assert.equal(digitsThatAgree(0.10049, 0.12351, 2) >= 3, true);
  for (const [from, to] of [[1.4553, 1.2921], [1.3849, 1.1062], [0.3349, 0.6651], [-0.2049, 0.1049]]) {
    const digits = digitsThatAgree(from, to);
    assert.equal(roundsApart(from, to, digits), false);
  }
});

test('the subtraction is written out only when the rounded figures disagree', () => {
  assert.equal(beforeRounding(1.5401, 1.7799), '');
  // The difference is always the second figure minus the first, as everywhere on the site.
  assert.equal(beforeRounding(1.4553, 1.2921), '1.292 \u2212 1.455 = \u22120.163');
  // A negative figure being taken away goes in brackets, so two minus signs never meet.
  assert.equal(beforeRounding(-0.2049, 0.1049), '0.105 \u2212 (\u22120.205) = 0.310');
});
