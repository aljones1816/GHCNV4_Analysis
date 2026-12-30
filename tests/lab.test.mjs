// Checks of the arithmetic the Lab and the ocean lesson do in the browser.
// Run with: node --test tests/*.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { FLEET_BIASES, correctedFleet, fleetBias, fleetShares, inventedOcean, measuredByFleet } from '../public/story/invented.js';
import {
  coverageOf, coveragePercent, outsideAreas, parseRow, percentiles, randomBoxes, regionParts, regionalMean, regionalSeries,
  seededRandom, weightedMean,
} from '../public/gridmath.js';
import { changeAlong, linearTrend, periodMeans, rollingTrends } from '../public/stats.js';

const close = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not ${expected}`);
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/* ---------- Averages over grid boxes ---------- */

// Four boxes: two in each hemisphere, the polar ones a quarter of the weight of the others.
const lat = [62.5, 2.5, -2.5, -62.5];
const lon = [2.5, 2.5, 2.5, 2.5];
const weight = [0.25, 1, 1, 0.25];

test('a row of the grid file is hundredths of a degree, with gaps', () => {
  assert.deepEqual(parseRow('12,,-40,0'), [0.12, null, -0.4, 0]);
});

test('boxes are weighted by area and gaps are left out', () => {
  const [{ weights }] = regionParts(lat, weight);
  close(weightedMean([4, 1, 1, 4], weights), (0.25 * 4 + 1 + 1 + 0.25 * 4) / 2.5);
  close(weightedMean([4, null, 1, null], weights), (0.25 * 4 + 1) / 1.25);
  assert.equal(weightedMean([null, null, null, null], weights), null);
});

test('hemispheres are averaged separately and joined by their share of the area', () => {
  const parts = regionParts(lat, weight, { byHemisphere: true });
  close(parts[0].share + parts[1].share, 1);
  // The north has one box with data, the south has both: the lone northern box stands for its whole half.
  close(regionalMean([null, 2, 0, 0], parts), 0.5 * 2 + 0.5 * 0);
  // Pooled into one average the same field gives less weight to the north.
  close(regionalMean([null, 2, 0, 0], regionParts(lat, weight)), 2 / 2.25);
  // With nothing in one hemisphere there is no global value.
  assert.equal(regionalMean([null, null, 1, 1], parts), null);
});

test('a band of latitude takes only the boxes inside it', () => {
  const parts = regionParts(lat, weight, { south: -30, north: 30 });
  close(regionalMean([9, 1, 3, 9], parts), 2);
});

test('leaving boxes out changes the average and the coverage', () => {
  const parts = regionParts(lat, weight);
  const field = [4, 1, 1, 4];
  const keep = outsideAreas(lat, lon, [{ south: 60 }]);
  assert.deepEqual(keep, [false, true, true, true]);
  close(regionalMean(field, parts, keep), (1 + 1 + 0.25 * 4) / 2.25);
  close(coveragePercent(field, parts, keep), (100 * 2.25) / 2.5);
  close(coveragePercent(field, parts), 100);
  assert.deepEqual(coverageOf([1, null, 0, null]), [true, false, true, false]);
});

test('a random draw keeps the asked number of allowed boxes and repeats with its seed', () => {
  const allowed = Array.from({ length: 200 }, (_, i) => i % 4 !== 0);
  const first = randomBoxes(allowed, 30, seededRandom(7));
  const again = randomBoxes(allowed, 30, seededRandom(7));
  const other = randomBoxes(allowed, 30, seededRandom(8));
  assert.equal(first.filter(Boolean).length, 30);
  assert.ok(first.every((kept, i) => !kept || allowed[i]));
  assert.deepEqual(first, again);
  assert.notDeepEqual(first, other);
});

test('percentiles interpolate between the sorted values', () => {
  assert.deepEqual(percentiles([4, 1, 3, 2, null], [0, 50, 100]), [1, 2.5, 4]);
});

test('the browser\'s average of the land grid matches the published land series', () => {
  // The Lab works from yearly box values and the site from monthly ones, so the
  // two agree closely, not exactly.
  const grid = JSON.parse(readFileSync(new URL('../public/data/grid.json', import.meta.url)));
  const site = JSON.parse(readFileSync(new URL('../public/data/temperature.json', import.meta.url)));
  const parts = regionParts(grid.lat, grid.weight, { byHemisphere: true });
  const mine = regionalSeries(grid.raw.map(parseRow), parts);
  const count = site.last_complete_year - site.first_year + 1;
  const theirs = periodMeans(site.monthly.global.raw, count, ALL_MONTHS);
  const years = Array.from({ length: count }, (_, i) => site.first_year + i);
  let total = 0;
  for (let i = 0; i < count; i++) total += (mine[i] - theirs[i]) ** 2;
  assert.ok(Math.sqrt(total / count) < 0.03, 'yearly values differ by more than 0.03 °C rms');
  close(changeAlong(linearTrend(years, mine.slice(0, count))), changeAlong(linearTrend(years, theirs)), 0.03);
});

/* ---------- Trends over a stretch of years ---------- */

test('the change along a trend is its slope times its length', () => {
  const years = [2000, 2001, 2002, 2003, 2004];
  close(changeAlong(linearTrend(years, years.map((year) => 0.5 * (year - 2000) + 3))), 2);
  assert.equal(changeAlong(null), null);
});

test('rolling trends cover every complete run of the given length', () => {
  const years = Array.from({ length: 20 }, (_, i) => 1990 + i);
  // Flat for ten years, then rising 0.1 a year.
  const values = years.map((year) => (year < 2000 ? 0 : 0.1 * (year - 1999)));
  const runs = rollingTrends(years, values, 5);
  assert.equal(runs.length, 16);
  assert.deepEqual([runs[0].start, runs[0].end], [1990, 1994]);
  close(runs[0].perDecade, 0);
  close(runs[15].perDecade, 1);
  // A gap removes the runs that would include it.
  const gappy = values.slice();
  gappy[7] = null;
  assert.equal(rollingTrends(years, gappy, 5).length, 11);
});

/* ---------- The invented ocean ---------- */

test('the fleet\'s shares add up to one in every year', () => {
  for (let year = 1900; year <= 2020; year++) {
    const { bucket, intake, buoy } = fleetShares(year);
    close(bucket + intake + buoy, 1);
    assert.ok(bucket >= 0 && intake >= 0 && buoy >= 0);
  }
  assert.ok(fleetShares(1920).bucket > 0.9);
  assert.ok(fleetShares(1943).intake > 0.7);
  assert.equal(fleetShares(1979).buoy, 0);
  assert.ok(fleetShares(2020).buoy > 0.8);
});

test('the invented ocean warms at exactly the stated rate, overall and recently', () => {
  const ocean = inventedOcean();
  const whole = linearTrend(ocean.years, ocean.truth);
  close(whole.perDecade, 0.08, 1e-9);
  const from = ocean.recent - ocean.years[0];
  close(linearTrend(ocean.years.slice(from), ocean.truth.slice(from)).perDecade, 0.08, 1e-9);
});

test('a changing fleet exaggerates the long trend and mutes the recent one', () => {
  const ocean = inventedOcean();
  const measured = measuredByFleet(ocean);
  const from = ocean.recent - ocean.years[0];
  assert.ok(linearTrend(ocean.years, measured).perDecade > 0.1);
  assert.ok(linearTrend(ocean.years.slice(from), measured.slice(from)).perDecade < 0.07);
  // Early on the fleet reads cold by nearly the whole bucket bias.
  close(fleetBias(ocean.shares)[0], 0.97 * FLEET_BIASES.bucket + 0.03 * FLEET_BIASES.intake);
});

test('correcting with the right biases recovers the truth; with the wrong ones it does not', () => {
  const ocean = inventedOcean();
  const measured = measuredByFleet(ocean);
  correctedFleet(ocean, measured).forEach((value, i) => close(value, ocean.truth[i]));
  const wrong = correctedFleet(ocean, measured, { bucket: -0.1, intake: 0.2, buoy: 0 });
  close(wrong[0] - ocean.truth[0], 0.97 * -0.1);
});

test('a fleet with no biases measures the truth however its mix changes', () => {
  const ocean = inventedOcean();
  measuredByFleet(ocean, { bucket: 0, intake: 0, buoy: 0 }).forEach((value, i) => close(value, ocean.truth[i]));
});
