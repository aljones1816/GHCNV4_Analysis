// The arithmetic behind the story's demonstrations. Nothing in here touches
// the page, so it runs under node and is tested there (tests/story.test.mjs),
// including against the numbers the pipeline works out in Python
// (scripts/story_data.py), which this file repeats step for step.

import { isNumber } from '../stats.js';

export const EARTH_RADIUS_KM = 6371;
/** How far a neighbour may be and still count, and how many of the nearest are used. */
export const RADIUS_KM = 1200;
export const MAX_NEIGHBOURS = 8;

const radians = (degrees) => (degrees * Math.PI) / 180;

/** Distance over the sphere between two points given in degrees (the haversine formula). */
export function greatCircleKm(lat1, lon1, lat2, lon2) {
  const a = Math.sin(radians(lat2 - lat1) / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(radians(lon2 - lon1) / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

/** Weight of a neighbour: 1 beside the target, falling in a straight line to 0 at the radius. */
export function taperWeight(distanceKm, radiusKm = RADIUS_KM) {
  return Math.max(0, 1 - distanceKm / radiusKm);
}

/**
 * Estimate one value from neighbours listed nearest first. `values[i]` is
 * neighbour i's value (null if it has none) and `distances[i]` how far away
 * it is. The nearest `most` neighbours that have a value and lie inside the
 * radius are averaged, each weighted by taperWeight. Returns
 * { value, used }, where `used` lists the neighbours that took part; value
 * is null if there were none.
 */
export function estimateFromNeighbours(values, distances, { radiusKm = RADIUS_KM, most = MAX_NEIGHBOURS } = {}) {
  let total = 0;
  let weights = 0;
  const used = [];
  for (let i = 0; i < values.length && used.length < most; i++) {
    const weight = taperWeight(distances[i], radiusKm);
    if (!isNumber(values[i]) || weight <= 0) continue;
    total += weight * values[i];
    weights += weight;
    used.push(i);
  }
  return { value: weights > 0 ? total / weights : null, used };
}

/** The estimate for every month of a withheld station: neighbours are [{ km, anomaly: [...] }], nearest first. */
export function estimateSeries(neighbours, months, options = {}) {
  const distances = neighbours.map((neighbour) => neighbour.km);
  return Array.from({ length: months }, (_, month) => (
    estimateFromNeighbours(neighbours.map((neighbour) => neighbour.anomaly[month]), distances, options).value
  ));
}

/** Root mean square difference over the points both lists have, or null if they share none. */
export function rmse(a, b) {
  let total = 0;
  let count = 0;
  for (let i = 0; i < a.length; i++) {
    if (!isNumber(a[i]) || !isNumber(b[i])) continue;
    total += (a[i] - b[i]) ** 2;
    count += 1;
  }
  return count ? Math.sqrt(total / count) : null;
}

/** Root mean square of a list about zero: the miss of always guessing "normal". */
export function spread(values) {
  return rmse(values, values.map((value) => (isNumber(value) ? 0 : null)));
}

/* ---------- Empty grid boxes ---------- */

/** For each box, the other boxes whose centres are within reach, nearest first: [{ index, km }]. */
export function boxNeighbours(lat, lon, reachKm = RADIUS_KM) {
  return lat.map((_, i) => {
    const near = [];
    for (let j = 0; j < lat.length; j++) {
      if (j === i) continue;
      // Boxes more than the reach apart in latitude alone cannot be within it.
      if (Math.abs(lat[j] - lat[i]) * 111.2 > reachKm) continue;
      const km = greatCircleKm(lat[i], lon[i], lat[j], lon[j]);
      if (km <= reachKm) near.push({ index: j, km });
    }
    return near.sort((a, b) => a.km - b.km || a.index - b.index);
  });
}

/**
 * One year of the grid with its empty boxes estimated from the observed boxes
 * around them, by the same rule as for stations. Only boxes with weight are
 * filled, and only from observed boxes, never from other estimates. Returns
 * { field, estimated }: the filled field, and true for each value that is an
 * estimate. A box with nothing in reach stays null.
 */
export function fillField(field, weights, neighbours, { reachKm = RADIUS_KM, most = MAX_NEIGHBOURS } = {}) {
  const filled = field.slice();
  const estimated = field.map(() => false);
  for (let i = 0; i < field.length; i++) {
    if (isNumber(field[i]) || !(weights[i] > 0)) continue;
    const near = neighbours[i];
    const { value } = estimateFromNeighbours(
      near.map((each) => field[each.index]),
      near.map((each) => each.km),
      { radiusKm: reachKm, most },
    );
    if (value === null) continue;
    filled[i] = value;
    estimated[i] = true;
  }
  return { field: filled, estimated };
}

/* ---------- A break in a record ---------- */

/**
 * Split a series before `index` and replace each side by its mean.
 * Returns { before, after, step, scatter }: the two means, how far the later
 * one sits from the earlier, and the root mean square of what is left over.
 */
export function splitAt(values, index) {
  const sides = [values.slice(0, index).filter(isNumber), values.slice(index).filter(isNumber)];
  if (!sides[0].length || !sides[1].length) return null;
  const means = sides.map((side) => side.reduce((sum, value) => sum + value, 0) / side.length);
  const squares = sides.map((side, i) => side.reduce((sum, value) => sum + (value - means[i]) ** 2, 0));
  return {
    before: means[0],
    after: means[1],
    step: means[1] - means[0],
    scatter: Math.sqrt((squares[0] + squares[1]) / (sides[0].length + sides[1].length)),
  };
}

/** The split that leaves the least scatter, keeping at least `margin` points on each side. */
export function bestSplit(values, margin = 5) {
  let best = null;
  for (let index = margin; index <= values.length - margin; index++) {
    const found = splitAt(values, index);
    if (found && (!best || found.scatter < best.scatter)) best = { index, ...found };
  }
  return best;
}

/** The mean of several series, point by point, over those that have a value. */
export function meanOfSeries(series) {
  return series[0].map((_, i) => {
    const present = series.map((values) => values[i]).filter(isNumber);
    return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
  });
}

/** Twelve-month means of a monthly list starting in January: null for a year with fewer than `least` months. */
export function yearlyMeans(monthly, least = 10) {
  const years = [];
  for (let start = 0; start + 12 <= monthly.length; start += 12) {
    const present = monthly.slice(start, start + 12).filter(isNumber);
    years.push(present.length >= least ? present.reduce((sum, value) => sum + value, 0) / present.length : null);
  }
  return years;
}

/** Mean of the `size` values centred on each point, where at least `least` of them exist; null elsewhere. */
export function centredMean(values, size, least = size) {
  const half = Math.floor(size / 2);
  return values.map((_, i) => {
    if (i - half < 0 || i - half + size > values.length) return null;
    const present = values.slice(i - half, i - half + size).filter(isNumber);
    return present.length >= least ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
  });
}

/** The middle value of a list of numbers, or null if it has none. */
export function median(values) {
  const sorted = values.filter(isNumber).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
