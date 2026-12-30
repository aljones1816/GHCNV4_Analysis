// The numbers the story's prose quotes about Simple World, all read from
// data/simpleworld.json. The words are in index.html; each number there is a
// <span data-value="sw-…"> that this fills, so the text cannot drift from the
// model's results.

import { isNumber, linearTrend } from '../../stats.js';
import { plain, signed } from '../stepper.js';
import { occupiedBoxes } from './faults.js';
import { reporting } from './world.js';

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** Root-mean-square difference between two yearly records from a year on, over the years both have. */
function missFrom(first, a, b) {
  let sum = 0;
  let count = 0;
  a.forEach((value, i) => {
    if (i + 1 < first || !isNumber(value) || !isNumber(b[i])) return;
    sum += (value - b[i]) ** 2;
    count += 1;
  });
  return Math.sqrt(sum / count);
}

export function quotes(world) {
  const { stations, scores, story } = world;
  const south = stations.opened.filter((_, i) => stations.lat[i] < 0).sort((a, b) => a - b);
  const cap = stations.opened.filter((_, i) => stations.landmass[i] === 'cap').sort((a, b) => a - b);
  const year = world.baseline[1];
  const used = stations.id.map((_, i) => i).filter((i) => stations.used[i] && reporting(stations, i, year));
  const found = world.homogenization.with_histories;
  const [crowded, sparse] = story.two_regions.regions;
  const first = story.first_station.station;
  const neighbours = story.relocation.neighbours.length;
  // The first thermometer south of the equator, and the first year it is no longer the only one.
  const lone = story.lone_station;
  const LATE_FROM = lone.alone_until + 1;
  const loneMove = lone.events.find((event) => event.kind === 'relocation');
  // The year the finished record is furthest from the truth.
  const errors = world.series.planet_filled.map((value, i) => (isNumber(value) ? Math.abs(value - world.truth.planet[i]) : -1));
  const worst = errors.indexOf(Math.max(...errors));
  const late = (values) => {
    const xs = [];
    const ys = [];
    values.forEach((value, i) => {
      if (i + 1 >= LATE_FROM && isNumber(value) && isNumber(world.series.planet_filled[i])) {
        xs.push(i + 1);
        ys.push(value);
      }
    });
    return signed(linearTrend(xs, ys).perDecade * 10, 2);
  };
  // How far below the true trend the finished record's trend is, in each kind of world.
  const shortfalls = Object.values(world.scenarios).map(({ scores: each }) => (
    each.planet_filled.true_trend_c_per_century - each.planet_filled.trend_c_per_century));
  return {
    'sw-years': world.years,
    'sw-land-percent': `${Math.round(world.grid.land_percent)}%`,
    'sw-first-count': stations.reporting[0],
    'sw-first-station': stations.name[first],
    'sw-first-closed': stations.closed[first],
    'sw-south-first': south[0],
    'sw-south-second': south[1],
    'sw-cap-first': cap[0],
    'sw-station-count': world.station_count,
    'sw-stations-used': world.stations_used,
    'sw-unused-others': world.station_count - world.stations_used - 1,
    'sw-move-station': stations.name[story.relocation.station],
    'sw-move-count': NUMBER_WORDS[neighbours] || neighbours,
    'sw-changes': found.true_changes,
    'sw-matched': found.matched,
    'sw-missed': found.missed,
    'sw-unaided-matched': world.homogenization.statistics_only.matched,
    'sw-region-area': `${crowded.area_million_km2.toFixed(1)} million km²`,
    'sw-crowded-count': crowded.stations.length,
    'sw-sparse-count': sparse.stations.length,
    // Every land record over the same years, from the first in which all of them have a value.
    'sw-common-first': scores.land_raw.common.first_year,
    'sw-naive-absolute-miss': plain(scores.naive_absolute.common.rmse, 2),
    'sw-naive-anomaly-miss': plain(scores.naive_anomaly.common.rmse, 2),
    'sw-land-raw-miss': plain(scores.land_raw.common.rmse, 2),
    'sw-land-homogenized-miss': plain(scores.land_homogenized.common.rmse, 2),
    'sw-land-filled-miss': plain(scores.land_filled.common.rmse, 2),
    'sw-planet-miss': plain(scores.planet_filled.common.rmse, 2),
    'sw-worst-miss': plain(errors[worst], 1),
    'sw-worst-year': worst + 1,
    // The lone southern station, and the same records with its own faults taken out of its readings.
    'sw-lone-station': stations.name[lone.station],
    'sw-lone-first': lone.first_year,
    'sw-lone-until': lone.alone_until,
    'sw-late-from': LATE_FROM,
    'sw-lone-share': `${Math.round(lone.share_percent.land[lone.first_year - 1])}%`,
    'sw-lone-move-year': loneMove ? loneMove.year : '',
    'sw-lone-move-shift': loneMove ? plain(Math.abs(loneMove.shift_c), 1) : '',
    'sw-lone-fixed-anomaly-miss': plain(lone.runs.station_faults_removed.naive_anomaly.rmse, 2),
    'sw-lone-fixed-grid-miss': plain(lone.runs.station_faults_removed.land_raw.rmse, 2),
    'sw-lone-fixed-planet-miss': plain(lone.runs.station_faults_removed.planet_filled.rmse, 2),
    'sw-late-anomaly-miss': plain(missFrom(LATE_FROM, world.series.naive_anomaly, world.truth.land), 2),
    'sw-late-grid-miss': plain(missFrom(LATE_FROM, world.series.land_raw, world.truth.land), 2),
    'sw-land-boxes': world.grid.land_fraction.filter((share) => share > 0).length,
    'sw-grid-year': year,
    'sw-occupied': occupiedBoxes(stations, used, world.grid.size).length,
    'sw-flat-trend': signed(world.scenarios.flat.scores.planet_filled.trend_c_per_century, 2),
    'sw-flat-true-trend': signed(world.scenarios.flat.scores.planet_filled.true_trend_c_per_century, 2),
    'sw-cooling-trend': signed(world.scenarios.cooling.scores.planet_filled.trend_c_per_century, 2),
    'sw-cooling-true-trend': signed(world.scenarios.cooling.scores.planet_filled.true_trend_c_per_century, 2),
    'sw-shortfall-least': plain(Math.min(...shortfalls), 1),
    'sw-shortfall-most': plain(Math.max(...shortfalls), 1),
    'sw-late-trend': late(world.series.planet_filled),
    'sw-late-true-trend': late(world.truth.planet),
  };
}
