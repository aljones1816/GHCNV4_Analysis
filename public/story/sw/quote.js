// The numbers the story's prose quotes about Simple World, all read from
// data/simpleworld.json. The words are in index.html; each number there is a
// <span data-value="sw-…"> that this fills, so the text cannot drift from the
// model's results.

import { isNumber, linearTrend } from '../../stats.js';
import { plain, signed } from '../stepper.js';
import { occupiedBoxes } from './faults.js';
import { reporting } from './world.js';

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const LATE_FROM = 31;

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
  return {
    'sw-years': world.years,
    'sw-land-percent': `${Math.round(world.grid.land_percent)}%`,
    'sw-first-count': stations.reporting[0],
    'sw-first-station': stations.name[first],
    'sw-first-closed': stations.closed[first],
    'sw-south-first': south[0],
    'sw-south-second': south[1],
    'sw-cap-first': cap[0] + 1,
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
    'sw-naive-anomaly-miss': plain(scores.naive_anomaly.rmse, 2),
    'sw-land-raw-miss': plain(scores.land_raw.rmse, 2),
    'sw-land-homogenized-miss': plain(scores.land_homogenized.rmse, 2),
    'sw-land-filled-miss': plain(scores.land_filled.rmse, 2),
    'sw-land-boxes': world.grid.land_fraction.filter((share) => share > 0).length,
    'sw-grid-year': year,
    'sw-occupied': occupiedBoxes(stations, used, world.grid.size).length,
    'sw-flat-trend': signed(world.scenarios.flat.scores.planet_filled.trend_c_per_century, 2),
    'sw-flat-true-trend': signed(world.scenarios.flat.scores.planet_filled.true_trend_c_per_century, 2),
    'sw-cooling-trend': signed(world.scenarios.cooling.scores.planet_filled.trend_c_per_century, 2),
    'sw-cooling-true-trend': signed(world.scenarios.cooling.scores.planet_filled.true_trend_c_per_century, 2),
    'sw-late-trend': late(world.series.planet_filled),
    'sw-late-true-trend': late(world.truth.planet),
  };
}
