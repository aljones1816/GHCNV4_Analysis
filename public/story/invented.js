// An invented ocean and the fleet that measures it, for the one figure in the
// story that is an illustration and not data. Everything here is made up, at
// about the size found in the real record, and the figure says so. No DOM in
// here, so it runs under node too.

import { mean } from '../stats.js';

/** Repeatable noise, so the invented weather is the same on every visit. */
export function noise(seed) {
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Three uniform numbers added together are near enough bell-shaped: mean 0, standard deviation 1.
  return () => (uniform() + uniform() + uniform() - 1.5) * 2;
}

/* ---------- An ocean measured by a fleet whose methods change ---------- */

// How far each way of taking the sea's temperature reads from the truth, in
// °C. Round numbers of about the size reported for the real fleet: uninsulated
// buckets cool before they are read (Folland and Parker 1995), engine-room
// intakes read warm (Kennedy et al. 2011), and buoys are taken as the reference.
export const FLEET_BIASES = { bucket: -0.2, intake: 0.2, buoy: 0 };

/**
 * The share of a year's readings taken by each method. Invented, but shaped
 * like the real history: buckets until the late 1930s, a sudden move to engine
 * intakes during the Second World War, a mixed fleet afterwards in which
 * intakes slowly take over, and buoys from 1980 on.
 */
export function fleetShares(year) {
  const between = (from, to, start, end) => start + ((end - start) * (year - from)) / (to - from);
  let bucket;
  if (year < 1939) bucket = 0.97;
  else if (year < 1942) bucket = between(1938, 1942, 0.97, 0.2);
  else if (year < 1946) bucket = 0.2;
  else if (year < 1976) bucket = between(1946, 1975, 0.5, 0.2);
  else if (year < 1990) bucket = between(1975, 1990, 0.2, 0);
  else bucket = 0;
  const buoy = year < 1980 ? 0 : Math.min(0.85, between(1980, 2020, 0, 0.85));
  // Buoys take readings from ships of both kinds alike.
  bucket *= 1 - buoy;
  return { bucket, intake: 1 - buoy - bucket, buoy };
}

/** Take the straight-line trend out of a stretch of values, leaving them averaging zero. */
function flattened(values) {
  const n = values.length;
  const middle = (n - 1) / 2;
  const average = mean(values);
  let sxx = 0;
  let sxy = 0;
  values.forEach((value, i) => {
    sxx += (i - middle) ** 2;
    sxy += (i - middle) * (value - average);
  });
  const slope = sxx ? sxy / sxx : 0;
  return values.map((value, i) => value - average - slope * (i - middle));
}

/**
 * An ocean that warms steadily, with a little weather on top, and the fleet
 * that measures it. The weather is arranged to have no trend of its own,
 * before `recent` or after it, so the fitted trend of the true line is exactly
 * `perDecade` over the whole record and from `recent` on.
 */
export function inventedOcean({ firstYear = 1900, lastYear = 2020, perDecade = 0.08, recent = 1980, seed = 71 } = {}) {
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, i) => firstYear + i);
  const random = noise(seed);
  let spell = 0;
  const weather = years.map(() => {
    spell = 0.3 * spell + 0.06 * random();
    return spell;
  });
  const cut = recent - firstYear;
  const still = [...flattened(weather.slice(0, cut)), ...flattened(weather.slice(cut))];
  // Measured from the middle of 1961-1990, like the real anomalies.
  const truth = years.map((year, i) => (perDecade * (year - 1975.5)) / 10 + still[i]);
  return { years, truth, shares: years.map(fleetShares), perDecade, recent };
}

/** How far the fleet's average reads from the truth in each year, given each method's bias. */
export function fleetBias(shares, biases = FLEET_BIASES) {
  return shares.map((share) => share.bucket * biases.bucket + share.intake * biases.intake + share.buoy * biases.buoy);
}

/** What the fleet reports: the truth plus whatever its mix of methods adds that year. */
export function measuredByFleet(ocean, biases = FLEET_BIASES) {
  const bias = fleetBias(ocean.shares, biases);
  return ocean.truth.map((value, i) => value + bias[i]);
}

/** Take each method's assumed bias away from its own readings: measured minus the mix of assumed biases. */
export function correctedFleet(ocean, measured, assumed = FLEET_BIASES) {
  const bias = fleetBias(ocean.shares, assumed);
  return measured.map((value, i) => value - bias[i]);
}
