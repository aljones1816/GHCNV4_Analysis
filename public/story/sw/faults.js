// Chapters 3 and 4 of Simple World: a station that moved and the neighbours
// that show it, then crowded and empty regions, the grid, and what a grid box
// is worth.

import { difference, isNumber, mean } from '../../stats.js';
import { meanOfSeries } from '../estimate.js';
import { createMap } from '../worldmap.js';
import { regional } from '../projection.js';
import {
  chartFigure, fill, keyName, plain, signed, stepper, tween, whole,
} from '../stepper.js';
import {
  dot, landRings, line, paintWorld, pick, reporting, worldMap, worldPalette, yearAxis,
} from './world.js';

/** Set the length of each bar in a figure: every [data-bar="name"] gets shares[name], from 0 to 1. */
export function bars(root, shares) {
  for (const bar of root.querySelectorAll('[data-bar]')) {
    const share = shares[bar.dataset.bar];
    if (isNumber(share)) bar.style.setProperty('--share', `${(100 * Math.max(0, Math.min(1, share))).toFixed(1)}%`);
  }
}

/** The station that moved downhill: what its neighbours show, what the method estimated, what really happened. */
export async function swMove(figure, { load }) {
  const world = await load('simpleworld');
  const move = world.story.relocation;
  const { stations } = world;
  const first = stations.opened[move.station] + 1;
  const xs = Array.from({ length: world.years - first + 1 }, (_, i) => first + i);
  const cut = (list) => list.slice(first - 1);
  const station = cut(move.anomaly);
  const neighbours = meanOfSeries(move.neighbours.map((each) => cut(each.anomaly)));
  const apart = difference(station, neighbours);
  const each = move.neighbours.map((neighbour) => difference(station, cut(neighbour.anomaly)));
  const adjusted = cut(move.adjusted);
  const truth = cut(move.truth);
  const at = move.estimated_year - first;
  // The level of the difference in the twenty years on each side of the estimated break.
  const levels = xs.map((_, i) => {
    if (i < at - 20 || i >= at + 20) return null;
    return mean(i < at ? apart.slice(at - 20, at) : apart.slice(at, at + 20));
  });
  const others = stations.events.filter((event) => event.station === move.station && event.year !== move.year);

  const values = {
    station: stations.name[move.station],
    opened: stations.opened[move.station],
    count: move.neighbours.length,
    nearest: whole(move.neighbours[0].km),
    furthest: whole(move.neighbours[move.neighbours.length - 1].km),
    'estimated-year': move.estimated_year,
    'estimated-shift': signed(move.estimated_shift_c, 2),
    'true-year': move.year,
    'true-month': move.month,
    'true-shift': signed(move.true_shift_c, 2),
    'from-height': `${whole(move.from_m)} m`,
    'to-height': `${whole(move.to_m)} m`,
    fall: `${whole(move.from_m - move.to_m)} m`,
    'size-miss': plain(Math.abs(move.estimated_shift_c - move.true_shift_c), 2),
    'other-changes': others.length,
    'neighbour-changes': move.neighbours.reduce((sum, neighbour) => sum + neighbour.events.length, 0),
  };

  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    const base = { xs, labels: xs.map((year) => `Year ${year}`), domain: [first, world.years] };
    const present = apart.filter(isNumber).concat(...each.map((list) => list.filter(isNumber)));
    const half = Math.ceil(Math.max(...present.map(Math.abs)) * 2) / 2;
    const gap = { ...base, range: [-half, half], format: (value) => signed(value, 2) };
    return {
      values,
      how: [null, 'fade', 'fade', 'fade', 'fade'],
      models: [
        {
          ...base,
          keys: ['station', 'neighbours'],
          layers: [line('neighbours', theme.secondary, neighbours, { thin: true }), line('station', theme.series.raw, station)],
          rows: [pick('station', name('station'), theme.series.raw, station), pick('neighbours', name('neighbours'), theme.secondary, neighbours)],
        },
        {
          ...gap,
          keys: ['difference'],
          layers: [line('difference', theme.series.raw, apart)],
          rows: [pick('difference', name('difference'), theme.series.raw, apart)],
        },
        {
          ...gap,
          keys: ['each', 'difference'],
          layers: [...each.map((list, i) => line(`each${i}`, theme.context, list, { faded: true })), line('difference', theme.series.raw, apart)],
          rows: [pick('difference', name('difference'), theme.series.raw, apart)],
        },
        {
          ...gap,
          keys: ['difference', 'levels'],
          layers: [line('difference', theme.series.raw, apart, { thin: true }), line('levels', theme.mark, levels, { dash: 'short' })],
          events: [{ at: move.estimated_year - 0.5, label: `Estimated: year ${move.estimated_year}` }],
          rows: [pick('difference', name('difference'), theme.series.raw, apart)],
        },
        {
          ...base,
          keys: ['station', 'adjusted', 'truth'],
          layers: [line('station', theme.series.raw, station, { thin: true }), line('truth', theme.truth, truth), line('adjusted', theme.series.adjusted, adjusted)],
          events: [{ at: move.year + (move.month - 0.5) / 12, label: `Moved: year ${move.year}` }],
          rows: [
            pick('station', name('station'), theme.series.raw, station),
            pick('adjusted', name('adjusted'), theme.series.adjusted, adjusted),
            pick('truth', name('truth'), theme.truth, truth),
          ],
        },
      ],
    };
  });
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}

/** How many of the planet's planted faults the method found, by size. The table is in the page; this fills it. */
export async function swBreaks(figure, { load }) {
  const world = await load('simpleworld');
  const found = world.homogenization.with_histories;
  const unaided = world.homogenization.statistics_only;
  const values = {
    changes: found.true_changes, matched: found.matched, missed: found.missed, false: found.false,
    'unaided-matched': unaided.matched,
    'size-error': plain(found.size_error_rms_c, 2),
  };
  const shares = {};
  found.by_size.forEach((bin, i) => {
    values[`true-${i}`] = bin.true;
    values[`found-${i}`] = bin.matched;
    values[`unaided-${i}`] = unaided.by_size[i].matched;
    shares[`found-${i}`] = bin.matched / bin.true;
    shares[`unaided-${i}`] = unaided.by_size[i].matched / bin.true;
  });
  fill(figure, values);
  bars(figure, shares);
  return null;
}

/** Two regions of the same area, one crowded and one nearly empty, averaged two ways. */
export async function swRegions(figure, { load }) {
  const world = await load('simpleworld');
  const axis = yearAxis(world);
  const data = world.story.two_regions;
  const { stations } = world;
  const [crowded, sparse] = data.regions;
  const rings = landRings(world);
  const gaps = difference(data.pooled, data.by_region).filter(isNumber).map(Math.abs);
  const worst = data.pooled.reduce((best, value, i) => {
    const gap = isNumber(value) && isNumber(data.by_region[i]) ? Math.abs(value - data.by_region[i]) : -1;
    return gap > best.gap ? { gap, year: i + 1 } : best;
  }, { gap: -1, year: 0 });

  const values = {
    'crowded-count': crowded.stations.length,
    'sparse-count': sparse.stations.length,
    area: `${crowded.area_million_km2.toFixed(1)} million km²`,
    'crowded-share': `${Math.round((100 * crowded.stations.length) / (crowded.stations.length + sparse.stations.length))}%`,
    'typical-gap': plain(mean(gaps), 2),
    'worst-gap': plain(worst.gap, 1),
    'worst-year': worst.year,
    'first-year': data.by_region.findIndex(isNumber) + 1,
  };

  const maps = [...figure.querySelectorAll('[data-role="map"]')].map((holder, i) => {
    const region = data.regions[i];
    const margin = 7;
    return {
      region,
      map: createMap(holder, regional({
        south: region.south - margin, north: region.north + margin, west: region.west - margin * 1.5, east: region.east + margin * 1.5,
      }), { label: `${holder.dataset.label || ''}`, most: 380 }),
    };
  });
  const drawMaps = (theme) => {
    maps.forEach(({ region, map }, i) => {
      map.show((tools) => {
        const { ctx, place } = tools;
        ctx.save();
        tools.clip();
        ctx.fillStyle = theme.sea;
        ctx.fillRect(0, 0, tools.width, tools.height);
        tools.land(rings, { fill: theme.ground, stroke: theme.coast, lineWidth: 1 });
        const [x0, y0] = place(region.west, region.north);
        const [x1, y1] = place(region.east, region.south);
        ctx.strokeStyle = theme.places[i];
        ctx.lineWidth = 2;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        for (const index of region.stations) dot(ctx, place(stations.lon[index], stations.lat[index]), { radius: 2.6, fill: theme.ink, ring: theme.ground, ringWidth: 0.6 });
        ctx.restore();
        tools.frame(theme.coast, 1);
      });
    });
  };

  // The comparison starts when both regions have a station with a normal.
  const start = data.by_region.findIndex(isNumber) + 1;
  const made = chartFigure(figure, (theme) => {
    const name = (key) => keyName(figure, key);
    const [first, second] = theme.places;
    const cut = (list) => list.slice(start - 1);
    const span = { xs: cut(axis.xs), labels: cut(axis.labels), domain: [start, world.years] };
    const lines = { crowded: cut(crowded.anomaly), sparse: cut(sparse.anomaly), pooled: cut(data.pooled), byRegion: cut(data.by_region) };
    return {
      values,
      how: [null, 'fade'],
      models: [
        {
          ...span,
          keys: ['crowded', 'sparse'],
          layers: [line('crowded', first, lines.crowded), line('sparse', second, lines.sparse)],
          rows: [pick('crowded', name('crowded'), first, lines.crowded), pick('sparse', name('sparse'), second, lines.sparse)],
        },
        {
          ...span,
          keys: ['pooled', 'by-region'],
          layers: [
            line('crowded', first, lines.crowded, { faded: true }), line('sparse', second, lines.sparse, { faded: true }),
            line('pooled', theme.series.raw, lines.pooled, { dash: 'short' }), line('by-region', theme.ink, lines.byRegion),
          ],
          rows: [pick('pooled', name('pooled'), theme.series.raw, lines.pooled, { dash: 'short' }), pick('by-region', name('by-region'), theme.ink, lines.byRegion)],
        },
      ],
    };
  });
  made.after(() => drawMaps(worldPalette()));
  made.steps.redraw();
  return { redraw: made.steps.redraw };
}

const boxArea = (south, size, radius) => {
  const sine = (degrees) => Math.sin((degrees * Math.PI) / 180);
  return radius * radius * ((size * Math.PI) / 180) * (sine(south + size) - sine(south));
};

/** Which grid boxes hold at least one of the stations, for a grid whose lines are shifted east by `shift` degrees. */
export function occupiedBoxes(stations, indices, size, shift = 0) {
  const boxes = new Map();
  for (const i of indices) {
    const row = Math.floor((stations.lat[i] + 90) / size);
    const column = Math.floor((((stations.lon[i] - shift + 180) % 360) + 360) % 360 / size);
    const key = row * 1000 + column;
    boxes.set(key, { south: -90 + row * size, west: -180 + column * size + shift, count: (boxes.get(key)?.count || 0) + 1 });
  }
  return [...boxes.values()];
}

/** The grid laid over the planet, then the chart redrawn so that every box has its true area. */
export async function swGrid(figure, { load }) {
  const world = await load('simpleworld');
  const { map, projection } = worldMap(figure);
  const { stations } = world;
  const size = world.grid.size;
  const year = world.baseline[1];
  const used = stations.id.map((_, i) => i).filter((i) => stations.used[i] && reporting(stations, i, year));
  const boxes = occupiedBoxes(stations, used, size);
  const landBoxes = world.grid.land_fraction.filter((share) => share > 0).length;
  const busiest = Math.max(...boxes.map((box) => box.count));
  const low = boxArea(0, size, world.radius_km);
  const high = boxArea(60, size, world.radius_km);
  const top = boxArea(80, size, world.radius_km);

  fill(figure, {
    year,
    stations: used.length,
    occupied: boxes.length,
    'land-boxes': landBoxes,
    busiest,
    size: `${size}°`,
    'low-area': `${(low / 1e6).toFixed(2)} million km²`,
    'high-area': `${(high / 1e6).toFixed(2)} million km²`,
    'top-share': `${Math.round((100 * top) / low)}%`,
    'high-share': `${Math.round((100 * high) / low)}%`,
  });

  let finish = () => {};
  const paint = (index, blend) => {
    const theme = worldPalette();
    projection.blend = blend;
    map.show((tools) => {
      const { ctx } = tools;
      paintWorld(tools, world, theme, { names: index === 0, lines: index === 0 });
      if (index > 0) {
        ctx.save();
        tools.clip();
        for (const box of boxes) {
          tools.box(box.south, box.west, size);
          ctx.fillStyle = theme.series.raw;
          ctx.globalAlpha = 0.16 + 0.5 * Math.min(1, box.count / 12);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = theme.lines;
        ctx.lineWidth = 0.75;
        for (let lat = -90 + size; lat < 90; lat += size) {
          ctx.beginPath();
          ctx.moveTo(...tools.place(-180, lat));
          ctx.lineTo(...tools.place(180, lat));
          ctx.stroke();
        }
        for (let lon = -180 + size; lon < 180; lon += size) {
          ctx.beginPath();
          ctx.moveTo(...tools.place(lon, -90));
          ctx.lineTo(...tools.place(lon, 90));
          ctx.stroke();
        }
        ctx.restore();
      }
      const radius = tools.width < 520 ? 1.3 : 1.9;
      for (const i of used) dot(ctx, tools.place(stations.lon[i], stations.lat[i]), { radius, fill: theme.ink });
    });
  };

  const steps = stepper(figure, (index, from) => {
    finish();
    finish = () => {};
    const target = index === 2 ? 1 : 0;
    if (from !== null && (index === 2 || from === 2)) finish = tween((t) => paint(index, target === 1 ? t : 1 - t), 900);
    else paint(index, target);
  });
  steps.redraw();
  return { redraw: steps.redraw };
}
