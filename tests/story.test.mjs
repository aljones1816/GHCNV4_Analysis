// Checks of the arithmetic behind the story's demonstrations, and that the
// browser's version of each calculation agrees with the pipeline's.
// Run with: node --test tests/*.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import { parseRow, regionParts, regionalMean } from '../public/gridmath.js';
import {
  MAX_NEIGHBOURS, RADIUS_KM, bestSplit, boxNeighbours, centredMean, estimateFromNeighbours, estimateSeries, fillField,
  greatCircleKm, meanOfSeries, median, rmse, splitAt, spread, taperWeight, yearlyMeans,
} from '../public/story/estimate.js';
import { correctedFleet, fleetShares, inventedOcean, measuredByFleet } from '../public/story/invented.js';
import { equalEarth, fit, parseOutline, regional } from '../public/story/projection.js';

const close = (actual, expected, tolerance = 1e-9) => assert.ok(
  Math.abs(actual - expected) < tolerance, `${actual} is not ${expected} to within ${tolerance}`,
);
const dataFile = (name) => new URL(`../public/data/${name}.json`, import.meta.url);
const read = (name) => JSON.parse(readFileSync(dataFile(name), 'utf8'));

/* ---------- distance and weight ---------- */

test('distance over the sphere', () => {
  close(greatCircleKm(0, 0, 0, 1), (Math.PI * 6371) / 180, 1e-9);
  close(greatCircleKm(-90, 0, 90, 0), Math.PI * 6371, 1e-6);
  close(greatCircleKm(10, 20, 10, 20), 0);
  close(greatCircleKm(48.2, 16.4, 51.5, -0.1), greatCircleKm(51.5, -0.1, 48.2, 16.4));
  // A degree of longitude shrinks with the cosine of the latitude.
  close(greatCircleKm(60, 0, 60, 1), greatCircleKm(0, 0, 0, 1) / 2, 0.01);
  // Across the date line is a short way, not most of the way round.
  close(greatCircleKm(0, 179.5, 0, -179.5), greatCircleKm(0, 0, 0, 1), 1e-6);
});

test('a neighbour counts fully beside the target and not at all at the radius', () => {
  close(taperWeight(0), 1);
  close(taperWeight(RADIUS_KM / 2), 0.5);
  close(taperWeight(RADIUS_KM), 0);
  close(taperWeight(RADIUS_KM * 2), 0);
  close(taperWeight(300, 600), 0.5);
});

/* ---------- estimating from neighbours ---------- */

test('an estimate is the weighted mean of the nearest neighbours that reported', () => {
  const { value, used } = estimateFromNeighbours([1, null, 3], [0, 100, 600]);
  close(value, (1 * 1 + 3 * 0.5) / 1.5);
  assert.deepEqual(used, [0, 2]);
});

test('only the nearest few neighbours are used, and none beyond the radius', () => {
  const values = [5, 5, 5, 5, 5, 5, 5, 5, 100, 100];
  const distances = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(estimateFromNeighbours(values, distances).used.length, MAX_NEIGHBOURS);
  close(estimateFromNeighbours(values, distances).value, 5);
  // A neighbour that did not report hands its place to the next one out.
  const gappy = [null, 5, 5, 5, 5, 5, 5, 5, 100, 100];
  assert.deepEqual(estimateFromNeighbours(gappy, distances).used, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(estimateFromNeighbours([4], [RADIUS_KM + 1]).value, null);
  assert.equal(estimateFromNeighbours([null, null], [10, 20]).value, null);
  assert.equal(estimateFromNeighbours([], []).value, null);
});

test('a field that is the same everywhere is estimated exactly, whatever the distances', () => {
  const neighbours = [{ km: 15, anomaly: [2, 2, null] }, { km: 700, anomaly: [2, null, null] }];
  assert.deepEqual(estimateSeries(neighbours, 3), [2, 2, null]);
});

test('the miss of an estimate and of assuming normal', () => {
  close(rmse([1, 2, null, 4], [1, 4, 9, null]), Math.sqrt((0 + 4) / 2));
  assert.equal(rmse([null], [1]), null);
  close(spread([3, -4, null]), Math.sqrt((9 + 16) / 2));
});

/* ---------- filling empty boxes ---------- */

test('an empty box is filled from observed boxes only, and only within reach', () => {
  // Five boxes along the equator, 5° apart (about 556 km).
  const lat = [0, 0, 0, 0, 0];
  const lon = [0, 5, 10, 15, 60];
  const weights = [1, 1, 1, 1, 1];
  const neighbours = boxNeighbours(lat, lon, RADIUS_KM);
  assert.deepEqual(neighbours[1].map((each) => each.index), [0, 2, 3]);
  assert.deepEqual(neighbours[4], []);

  const { field, estimated } = fillField([1, null, null, 4, null], weights, neighbours);
  assert.deepEqual(estimated, [false, true, true, false, false]);
  // Box 1 is 5° from box 0 and 10° from box 3; box 2 is the mirror image. Neither uses the other.
  const near = taperWeight(greatCircleKm(0, 0, 0, 5));
  const far = taperWeight(greatCircleKm(0, 0, 0, 10));
  close(field[1], (near * 1 + far * 4) / (near + far));
  close(field[2], (far * 1 + near * 4) / (near + far));
  // Nothing within reach of the last box: it stays unknown.
  assert.equal(field[4], null);
});

test('observed boxes are never changed and boxes without weight are never filled', () => {
  const lat = [0, 0, 0];
  const lon = [0, 5, 10];
  const neighbours = boxNeighbours(lat, lon);
  const { field, estimated } = fillField([2, null, null], [1, 0, 1], neighbours);
  assert.equal(field[0], 2);
  assert.equal(field[1], null);
  close(field[2], 2);
  assert.deepEqual(estimated, [false, false, true]);
  // A shorter reach leaves more unknown.
  const short = fillField([2, null, null], [1, 1, 1], neighbours, { reachKm: 600 });
  assert.deepEqual(short.estimated, [false, true, false]);
});

/* ---------- a break in a record ---------- */

test('a planted step is found where it was put, at the size it was given', () => {
  const values = Array.from({ length: 60 }, (_, i) => (i < 37 ? 0.3 : -0.5) + 0.05 * Math.sin(i * 1.7));
  const found = bestSplit(values);
  assert.equal(found.index, 37);
  close(found.step, -0.8, 0.03);
  assert.ok(found.scatter < 0.06);
  // Any other split leaves more scatter.
  assert.ok(splitAt(values, 30).scatter > found.scatter);
  assert.equal(splitAt(values, 0), null);
});

test('a series with no step has no split that stands out', () => {
  const flat = Array.from({ length: 40 }, (_, i) => 0.1 * Math.sin(i * 2.3));
  assert.ok(Math.abs(bestSplit(flat).step) < 0.08);
});

test('helpers for series', () => {
  assert.deepEqual(meanOfSeries([[1, null, 3], [3, null, null]]), [2, null, 3]);
  const year = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null, null];
  close(yearlyMeans(year)[0], 5.5);
  assert.equal(yearlyMeans([...year.slice(0, 9), null, null, null])[0], null);
  assert.deepEqual(centredMean([1, 2, 3, 4, 5], 3), [null, 2, 3, 4, null]);
  assert.equal(median([3, null, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
});

/* ---------- maps ---------- */

test('the world map gives every part of the surface its true share', () => {
  const { point } = equalEarth();
  // The area of a small patch on the map, divided by its area on the sphere, is the same everywhere.
  const ratio = (lat, lon) => {
    const d = 0.01;
    const [x0, y0] = point(lon, lat);
    const [x1, y1] = point(lon + d, lat);
    const [x2, y2] = point(lon, lat + d);
    const onMap = Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0));
    return onMap / (d * d * Math.cos((lat * Math.PI) / 180));
  };
  const reference = ratio(0, 0);
  for (const [lat, lon] of [[30, 40], [-55, -120], [75, 170], [-80, 10], [10, -179]]) {
    close(ratio(lat, lon) / reference, 1, 2e-3);
  }
});

test('a map fits its frame, north at the top', () => {
  const world = fit(equalEarth(), 800, 0);
  const [left] = world.place(-180, 0);
  const [right] = world.place(180, 0);
  close(left, 0, 1e-9);
  close(right, 800, 1e-9);
  assert.ok(world.place(0, 60)[1] < world.place(0, -60)[1]);
  const patch = fit(regional({ south: 40, north: 50, west: 0, east: 20 }), 400, 0);
  assert.deepEqual(patch.place(0, 50).map(Math.round), [0, 0]);
  assert.deepEqual(patch.place(20, 40).map(Math.round), [400, Math.round(patch.height)]);
  assert.deepEqual(parseOutline('M1,-2L3,-4ZM5,6L7,8'), [[[1, 2], [3, 4]], [[5, -6], [7, -8]]]);
});

/* ---------- the invented fleet ---------- */

test('the invented fleet is biased as the story says, and correcting with the true biases recovers the ocean', () => {
  const ocean = inventedOcean();
  const measured = measuredByFleet(ocean);
  const corrected = correctedFleet(ocean, measured);
  ocean.truth.forEach((value, i) => close(corrected[i], value, 1e-9));
  // Early on the fleet is all buckets, which read cold; at the end mostly buoys.
  const first = fleetShares(ocean.years[0]);
  close(first.bucket + first.intake + first.buoy, 1, 1e-9);
  assert.ok(first.bucket > 0.9);
  assert.ok(fleetShares(2020).buoy > 0.5);
  assert.ok(measured[0] < ocean.truth[0]);
});

/* ---------- the browser against the pipeline ---------- */

const have = (name) => existsSync(dataFile(name));

test('the browser repeats the pipeline’s estimate for every withheld station', { skip: !have('withheld') }, () => {
  const data = read('withheld');
  const degrees = (list) => list.map((value) => (value === null ? null : value / 100));
  assert.equal(data.sample.length, 24);
  for (const station of data.sample) {
    const neighbours = station.neighbours.map((each) => ({ km: each.km, anomaly: degrees(each.anomaly) }));
    const estimate = estimateSeries(neighbours, data.months, { radiusKm: data.method.radius_km, most: data.method.max_neighbours });
    // The file holds values rounded to hundredths, so the two can differ in the third decimal.
    close(rmse(estimate, degrees(station.anomaly)), station.rmse_shown, 0.01);
  }
  // The sample is spread across how isolated a station is, not picked for how well it turned out.
  const nearest = data.sample.map((station) => station.nearest_km);
  assert.ok(Math.min(...nearest) < 25 && Math.max(...nearest) > 200);
});

test('the browser repeats the pipeline’s gap filling', { skip: !(have('grid-combined') && have('story')) }, () => {
  const grid = read('grid-combined');
  const { gap_fill: gaps } = read('story');
  const parts = regionParts(grid.lat, grid.weight, { byHemisphere: true });
  const neighbours = boxNeighbours(grid.lat, grid.lon, gaps.reach_km);
  const whole = grid.weight.reduce((sum, value) => sum + value, 0);
  for (const year of [1900, 1925, 1950, 1987, grid.first_year + grid.years - 1]) {
    const i = year - grid.first_year;
    const observed = parseRow(grid[gaps.series][i]);
    const { field, estimated } = fillField(observed, grid.weight, neighbours, { reachKm: gaps.reach_km, most: gaps.max_neighbours });
    close(regionalMean(observed, parts), gaps.plain[i], 1e-3);
    close(regionalMean(field, parts), gaps.filled[i], 1e-3);
    const share = (100 * grid.weight.reduce((sum, value, k) => sum + (estimated[k] ? value : 0), 0)) / whole;
    close(share, gaps.estimated_percent[i], 0.06);
  }
});

test('the break example’s step is the one the page quotes', { skip: !have('story') }, () => {
  const { break: example } = read('story');
  const neighbours = meanOfSeries(example.neighbours.map((each) => each.anomaly));
  const difference = example.anomaly.map((value, i) => (value === null || neighbours[i] === null ? null : value - neighbours[i]));
  const found = bestSplit(difference);
  // A clear step, well away from either end of the record, and close to what NOAA's adjustment removes.
  assert.ok(Math.abs(found.step) > 0.5, `step ${found.step}`);
  assert.ok(found.index > 10 && found.index < difference.length - 10);
  const noaa = example.adjustment.filter((value) => value !== null);
  const largest = noaa.reduce((most, value) => (Math.abs(value) > Math.abs(most) ? value : most), 0);
  assert.ok(Math.abs(Math.abs(largest) - Math.abs(found.step)) < 0.5, `NOAA ${largest}, here ${found.step}`);
});
