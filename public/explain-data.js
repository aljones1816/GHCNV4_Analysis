// Invented stations, and an invented ocean, with the arithmetic behind the
// examples in the walkthrough. No DOM in here, so it runs under node too.

import { isNumber, mean } from './stats.js';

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

const round = (value, decimals = 1) => Number(value.toFixed(decimals));

/* ---------- Three stations with nothing in common but the weather ---------- */

export const BASELINE = [1961, 1990];

// `average` is the station's yearly average and `swing` how far its warmest
// and coldest months sit from it, in °C.
export const STATIONS = [
  { id: 'mountain', name: 'Mountain village', short: 'Mountain', average: 3, swing: 9, seed: 11 },
  { id: 'coast', name: 'Coastal town', short: 'Coast', average: 15, swing: 5, seed: 23 },
  { id: 'desert', name: 'Desert airfield', short: 'Desert', average: 24, swing: 10, seed: 37 },
];

/** What is usual at a station in each calendar month: coldest in midwinter, hottest in July. */
export function usualMonths(station) {
  return Array.from({ length: 12 }, (_, month) => (
    round(station.average - station.swing * Math.cos((2 * Math.PI * (month - 0.5)) / 12))
  ));
}

/**
 * A few years of monthly readings: what is usual for the month plus that
 * month's weather. Warm and cool spells carry over from one month to the
 * next, and the years shown run a little warmer than usual.
 */
export function monthlyReadings(station, years) {
  const usualYear = usualMonths(station);
  const random = noise(station.seed);
  let spell = 0;
  const usual = [];
  const readings = [];
  const anomalies = [];
  for (let i = 0; i < years * 12; i++) {
    spell = 0.5 * spell + random();
    usual.push(usualYear[i % 12]);
    readings.push(round(usualYear[i % 12] + 0.5 + spell));
    anomalies.push(round(readings[i] - usual[i]));
  }
  return { usual, readings, anomalies };
}

/**
 * Yearly averages at the three stations. All of them follow the same region:
 * the same steady warming and the same warm and cool years, each at its own
 * level and with a little weather of its own.
 */
export function yearlyRecords(firstYear, lastYear, perDecade) {
  const count = lastYear - firstYear + 1;
  const shared = noise(5);
  const region = Array.from({ length: count }, (_, i) => (perDecade / 10) * i + 0.25 * shared());
  return STATIONS.map((station) => {
    const own = noise(station.seed + 100);
    return region.map((value) => station.average + value + 0.15 * own());
  });
}

/** Each value minus the series' own average over the baseline years. */
export function anomaliesFrom(years, values, [start, end]) {
  const usual = mean(values.filter((_, i) => years[i] >= start && years[i] <= end));
  return values.map((value) => (isNumber(value) && usual !== null ? value - usual : null));
}

/** Average across stations, point by point, over the ones that reported. */
export function averageAcross(series) {
  return series[0].map((_, i) => mean(series.map((values) => values[i])));
}

/* ---------- A region where the truth is known ---------- */

/**
 * An invented region cut into squares. Each square has a temperature that is
 * usual for it (cold in the north and on the mountains in the north-west, hot
 * in the south) and a reading for this year. This year is warmer than usual
 * everywhere, and a little more so in the north.
 *
 * Over the whole region the usual temperature averages exactly 15.0 °C and
 * this year exactly 1.0 °C more, so there is a known answer to compare with.
 */
export function knownRegion(columns = 8, rows = 6) {
  const random = noise(91);
  const count = columns * rows;
  const usual = [];
  const change = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / columns);
    const column = i % columns;
    const north = 1 - row / (rows - 1);
    const onMountain = (row === 1 || row === 2) && (column === 1 || column === 2);
    usual.push(24 - 14 * north + 0.3 * column + 1.2 * random() - (onMountain ? 5 : 0));
    change.push(0.87 + 0.26 * north + 0.08 * random());
  }
  // Shift every square alike so the average lands on the target, in whole tenths of a degree.
  const settle = (values, target) => {
    const offset = target - mean(values);
    const tenths = values.map((value) => Math.round((value + offset) * 10));
    let spare = Math.round(target * 10 * count) - tenths.reduce((sum, value) => sum + value, 0);
    for (let i = 0; spare !== 0; i++) {
      tenths[i] += Math.sign(spare);
      spare -= Math.sign(spare);
    }
    return tenths;
  };
  const usualTenths = settle(usual, 15);
  const changeTenths = settle(change, 1);
  return {
    columns,
    rows,
    squares: usualTenths.map((tenths, i) => ({
      row: Math.floor(i / columns),
      column: i % columns,
      usual: tenths / 10,
      reading: (tenths + changeTenths[i]) / 10,
      anomaly: changeTenths[i] / 10,
    })),
  };
}

/**
 * What the stations on some of a region's squares say about the whole of it,
 * two ways, beside the truth. `chosen` lists the squares that have a station.
 */
export function regionEstimates(region, chosen) {
  const stations = chosen.map((index) => region.squares[index]);
  return {
    truth: {
      usual: mean(region.squares.map((square) => square.usual)),
      reading: mean(region.squares.map((square) => square.reading)),
      anomaly: mean(region.squares.map((square) => square.anomaly)),
    },
    reading: mean(stations.map((square) => square.reading)),
    anomaly: mean(stations.map((square) => square.anomaly)),
  };
}

/* ---------- Grid boxes ---------- */

/**
 * Two ways to average places that have warmed by different amounts. `boxes`
 * lists, for each box, how much it has warmed and how many stations it has.
 */
export function boxAverages(boxes) {
  const occupied = boxes.filter((box) => box.stations > 0);
  const stations = occupied.reduce((sum, box) => sum + box.stations, 0);
  if (stations === 0) return { everyStation: null, everyBox: null };
  return {
    everyStation: occupied.reduce((sum, box) => sum + box.change * box.stations, 0) / stations,
    everyBox: mean(occupied.map((box) => box.change)),
  };
}

const KM_PER_DEGREE = 111.195;
const RADIANS = Math.PI / 180;

/**
 * Size of the grid box centred on a latitude, and how much it counts for next
 * to a box that touches the equator. The weight is the box's area on the
 * sphere, the same formula as land_area_weights in scripts/ghcn_grid.py.
 */
export function boxShape(lat, size = 5) {
  const half = size / 2;
  const area = Math.sin((lat + half) * RADIANS) - Math.sin((lat - half) * RADIANS);
  return {
    heightKm: size * KM_PER_DEGREE,
    widthKm: size * KM_PER_DEGREE * Math.cos(lat * RADIANS),
    weight: area / Math.sin(size * RADIANS),
  };
}

/* ---------- A station that moved ---------- */

/**
 * A station and the average of its neighbours, as yearly anomalies. They
 * share the region's warming and its warm and cool years. In `moveYear` the
 * station's readings shift by `jump`. Where it stands now is taken as the
 * footing it shares with its neighbours, so it is the years before the move
 * that sit apart from them.
 */
export function movedStation(firstYear, lastYear, perDecade, moveYear, jump) {
  const count = lastYear - firstYear + 1;
  const shared = noise(71);
  const nearby = noise(72);
  const own = noise(73);
  const years = Array.from({ length: count }, (_, i) => firstYear + i);
  const region = years.map((_, i) => (perDecade / 10) * (i - count / 2) + 0.3 * shared());
  return {
    years,
    neighbours: region.map((value) => value + 0.05 * nearby()),
    station: region.map((value, i) => value + 0.12 * own() - (years[i] < moveYear ? jump : 0)),
  };
}

/** Size of a jump at `index`: the average from there on minus the average before it. */
export function jumpAt(values, index) {
  return mean(values.slice(index)) - mean(values.slice(0, index));
}

/** Shift the values before `index` by `size`, so they line up with the later ones. */
export function removeJump(values, index, size) {
  return values.map((value, i) => (isNumber(value) && i < index ? value + size : value));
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
