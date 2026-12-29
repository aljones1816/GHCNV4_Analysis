// Averages over the 5° grid boxes, for the Lab. This is the last step of the
// site's method (scripts/regions.py) done again in the browser, so that a
// reader can leave boxes out and see what changes. No DOM in here, so it runs
// under node too.
//
// A "field" is one year of the grid: one annual anomaly per box, or null for a
// box with no data that year. A "keep" list says which boxes may be used:
// true or false per box, or null for all of them.

import { isNumber } from './stats.js';

/** One row of a grid file, "12,,-40,…" in hundredths of a degree, as numbers in °C. */
export function parseRow(text) {
  return text.split(',').map((field) => (field === '' ? null : Number(field) / 100));
}

/**
 * Split a stretch of latitude into the parts that are averaged on their own.
 * Most regions are one part. With `byHemisphere` the two halves of the world
 * are averaged separately and joined by their share of the area, so that the
 * better-observed north does not stand in for gaps in the south.
 */
export function regionParts(lat, weight, { south = -90, north = 90, byHemisphere = false } = {}) {
  const inside = lat.map((value) => value > south && value < north);
  const whole = weight.map((value, i) => (inside[i] ? value : 0));
  if (!byHemisphere) return [{ weights: whole, share: 1 }];
  const halves = [
    whole.map((value, i) => (lat[i] > 0 ? value : 0)),
    whole.map((value, i) => (lat[i] < 0 ? value : 0)),
  ];
  const total = whole.reduce((sum, value) => sum + value, 0);
  return halves.map((weights) => ({ weights, share: weights.reduce((sum, value) => sum + value, 0) / total }));
}

/** Area-weighted mean of the boxes that have a value and are kept, or null if there are none. */
export function weightedMean(field, weights, keep = null) {
  let total = 0;
  let present = 0;
  for (let i = 0; i < field.length; i++) {
    if (weights[i] === 0 || !isNumber(field[i]) || (keep && !keep[i])) continue;
    total += field[i] * weights[i];
    present += weights[i];
  }
  return present > 0 ? total / present : null;
}

/** The regional mean of one field: null if any part of the region has no data at all. */
export function regionalMean(field, parts, keep = null) {
  let result = 0;
  for (const { weights, share } of parts) {
    if (share === 0) continue;
    const value = weightedMean(field, weights, keep);
    if (value === null) return null;
    result += share * value;
  }
  return result;
}

/** One regional mean per year. */
export function regionalSeries(fields, parts, keep = null) {
  return fields.map((field) => regionalMean(field, parts, keep));
}

/** Percent of the region's area in boxes that have a value and are kept. */
export function coveragePercent(field, parts, keep = null) {
  let covered = 0;
  let whole = 0;
  for (const { weights } of parts) {
    for (let i = 0; i < field.length; i++) {
      whole += weights[i];
      if (isNumber(field[i]) && (!keep || keep[i])) covered += weights[i];
    }
  }
  return whole > 0 ? (100 * covered) / whole : 0;
}

/** Repeatable random numbers between 0 and 1, so a shared link draws the same boxes. */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Keep `count` boxes chosen at random from those allowed (a Fisher-Yates
 * shuffle of the allowed ones). The same boxes are kept in every year, like a
 * fixed network of stations.
 */
export function randomBoxes(allowed, count, random) {
  const candidates = [];
  allowed.forEach((isAllowed, i) => {
    if (isAllowed) candidates.push(i);
  });
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const keep = allowed.map(() => false);
  for (const index of candidates.slice(0, count)) keep[index] = true;
  return keep;
}

/** The boxes that had a value in one field: the coverage of that year, to lay over other years. */
export function coverageOf(field) {
  return field.map(isNumber);
}

/** Boxes outside every listed area: [{ south, north, west, east }] in degrees, west to east. */
export function outsideAreas(lat, lon, areas) {
  return lat.map((latitude, i) => !areas.some((area) => {
    const inLatitude = latitude > (area.south ?? -90) && latitude < (area.north ?? 90);
    const west = area.west ?? -180;
    const east = area.east ?? 180;
    const inLongitude = west <= east ? lon[i] > west && lon[i] < east : lon[i] > west || lon[i] < east;
    return inLatitude && inLongitude;
  }));
}

/** The values at the given percentiles (0 to 100) of a list of numbers, by linear interpolation. */
export function percentiles(values, wanted) {
  const sorted = values.filter(isNumber).sort((a, b) => a - b);
  if (sorted.length === 0) return wanted.map(() => null);
  return wanted.map((percent) => {
    const position = (percent / 100) * (sorted.length - 1);
    const low = Math.floor(position);
    const high = Math.ceil(position);
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
  });
}
