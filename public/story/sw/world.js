// Simple World, as the figures see it: the chart it is drawn on, and the
// small helpers every Simple World figure shares.
//
// Everything drawn here is read from data/simpleworld.json, which the model
// in simpleworld/ writes. Nothing about the planet is decided in this file.

import { createMap } from '../worldmap.js';
import { readPalette } from '../stepper.js';
import { isNumber } from '../../stats.js';

const radians = (degrees) => (degrees * Math.PI) / 180;
const FONT = 'Archivo, system-ui, -apple-system, "Segoe UI", sans-serif';

/**
 * Simple World's chart. At blend 0 it is the plain chart of latitude against
 * longitude, on which every grid box is the same rectangle. At blend 1 the
 * lines of latitude are spaced by the sine of the latitude, so that every
 * part of the planet is drawn at its true share of the area. Both are the
 * same width and height, so a map can slide between them.
 */
export function chartProjection() {
  const projection = {
    name: 'Simple World',
    blend: 0,
    whole: true,
    left: -Math.PI,
    right: Math.PI,
    bottom: -Math.PI / 2,
    top: Math.PI / 2,
    point(lon, lat) {
      const phi = radians(lat);
      return [radians(lon), (1 - projection.blend) * phi + projection.blend * (Math.PI / 2) * Math.sin(phi)];
    },
  };
  return projection;
}

/** The colour roles of Simple World's maps, with the ones every figure uses. */
export function worldPalette() {
  const style = getComputedStyle(document.documentElement);
  const role = (name) => style.getPropertyValue(name).trim();
  return {
    ...readPalette(),
    sea: role('--sw-sea'),
    ground: role('--sw-land'),
    coast: role('--sw-coast'),
    lines: role('--sw-lines'),
  };
}

const outlines = new WeakMap();

/** Each landmass as a ring of [lon, lat], with points along its sides so they bend correctly when the chart does. */
export function landRings(world) {
  if (!outlines.has(world)) {
    outlines.set(world, world.landmasses.map((land) => {
      const ring = [];
      land.polygon.forEach(([lon, lat], i) => {
        const [nextLon, nextLat] = land.polygon[(i + 1) % land.polygon.length];
        for (let step = 0; step < 12; step += 1) ring.push([lon + ((nextLon - lon) * step) / 12, lat + ((nextLat - lat) * step) / 12]);
      });
      return ring;
    }));
  }
  return outlines.get(world);
}

const middleOf = (polygon) => [
  polygon.reduce((sum, point) => sum + point[0], 0) / polygon.length,
  polygon.reduce((sum, point) => sum + point[1], 0) / polygon.length,
];

/**
 * Draw the planet: sea, lines of latitude and longitude, land, high ground
 * and names. `tools` is what createMap hands to a painter.
 */
export function paintWorld(tools, world, theme, { names = true, relief = true, lines = true, fade = 1 } = {}) {
  const { ctx, width, place } = tools;
  ctx.save();
  tools.clip();
  ctx.fillStyle = theme.sea;
  ctx.fillRect(0, 0, tools.width, tools.height);

  if (lines) {
    ctx.strokeStyle = theme.lines;
    ctx.lineWidth = 0.75;
    for (let lat = -60; lat <= 60; lat += 30) {
      ctx.beginPath();
      ctx.moveTo(...place(-180, lat));
      ctx.lineTo(...place(180, lat));
      ctx.globalAlpha = lat === 0 ? 1 : 0.55;
      ctx.stroke();
    }
    ctx.globalAlpha = 0.55;
    for (let lon = -150; lon <= 150; lon += 30) {
      ctx.beginPath();
      ctx.moveTo(...place(lon, -90));
      ctx.lineTo(...place(lon, 90));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  ctx.globalAlpha = fade;
  tools.land(landRings(world), { fill: theme.ground, stroke: theme.coast, lineWidth: 1 });
  ctx.globalAlpha = 1;

  if (relief) {
    // High ground, as two rings around each summit.
    ctx.strokeStyle = theme.coast;
    ctx.lineWidth = 0.6;
    ctx.globalAlpha = 0.6 * fade;
    for (const land of world.landmasses) {
      for (const high of land.highlands) {
        if (high.lon_radius > 360) continue; // the cap's dome covers all of it
        for (const share of [0.9, 0.5]) {
          ctx.beginPath();
          for (let turn = 0; turn <= 48; turn += 1) {
            const angle = (turn / 48) * 2 * Math.PI;
            ctx.lineTo(...place(high.lon + Math.cos(angle) * high.lon_radius * share, high.lat + Math.sin(angle) * high.lat_radius * share));
          }
          ctx.closePath();
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  tools.frame(theme.coast, 1);

  if (names) {
    const size = width < 480 ? 9 : 11;
    ctx.font = `650 ${size}px ${FONT}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0.12em';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = theme.secondary;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    for (const land of world.landmasses) {
      ctx.strokeStyle = land.shape === 'island' ? theme.sea : theme.ground;
      const island = land.shape === 'island';
      if (island && width < 480) continue;
      const [lon, lat] = middleOf(land.polygon);
      const [x, y] = place(lon, land.id === 'cap' ? -80 : lat);
      const name = land.name.replace(/^the /, '').toUpperCase();
      let at = y;
      if (island) at = y - size - 2;
      else if (land.highlands.length && land.id !== 'cap') [, at] = place(lon, land.id === 'trine' ? 12 : lat - 14);
      ctx.strokeText(name, x, at);
      ctx.fillText(name, x, at);
    }
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    if (lines && width >= 480) {
      ctx.font = `500 10px ${FONT}`;
      ctx.textAlign = 'left';
      for (const lat of [60, 30, 0, -30, -60]) {
        const [x, y] = place(-180, lat);
        ctx.fillText(lat === 0 ? 'Equator' : `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}`, x + 5, y - 7);
      }
    }
  }
}

/** A dot for a thermometer. */
export function dot(ctx, [x, y], { radius = 2.2, fill, ring = null, ringWidth = 1 }) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (ring) {
    ctx.strokeStyle = ring;
    ctx.lineWidth = ringWidth;
    ctx.stroke();
  }
}

/** Was this station reporting in this year? */
export const reporting = (stations, index, year) => stations.opened[index] <= year && (stations.closed[index] === null || stations.closed[index] >= year);

/** Mount a map of the whole planet in a figure's stage. Returns { map, projection }. */
export function worldMap(figure, options = {}) {
  const projection = chartProjection();
  const map = createMap(options.stage || figure.querySelector('.stage'), projection, { label: figure.dataset.label || '', ...options });
  return { map, projection };
}

/** The years of the record, 1 to the last, and the chart-model fields that go with them. */
export function yearAxis(world) {
  const xs = Array.from({ length: world.years }, (_, i) => i + 1);
  return { xs, labels: xs.map((year) => `Year ${year}`), domain: [1, world.years] };
}

export const hundredths = (list) => list.map((value) => (isNumber(value) ? value / 100 : null));
export const line = (id, color, values, more = {}) => ({ id, color, kind: 'annual', values, ...more });
export const pick = (id, name, color, values, more = {}) => ({ id, name, color, values, ...more });

/** Root-mean-square of the gaps between two series, where both have a value. */
export function rms(a, b) {
  let sum = 0;
  let count = 0;
  a.forEach((value, i) => {
    if (!isNumber(value) || !isNumber(b[i])) return;
    sum += (value - b[i]) ** 2;
    count += 1;
  });
  return count ? Math.sqrt(sum / count) : null;
}

/** Wire a year slider and a play button. `show(year)` draws; returns { year }. */
export function yearControl(figure, { first, last, start, show }) {
  const slider = figure.querySelector('input[type="range"]');
  const output = figure.querySelector('output');
  const play = figure.querySelector('[data-role="play"]');
  slider.min = first;
  slider.max = last;
  slider.value = start;
  let timer = null;
  const paint = () => {
    output.textContent = slider.value;
    show(Number(slider.value));
  };
  const stop = () => {
    clearInterval(timer);
    timer = null;
    if (play) play.textContent = play.dataset.play;
  };
  slider.addEventListener('input', () => {
    stop();
    paint();
  });
  if (play) {
    play.dataset.play = play.textContent;
    play.addEventListener('click', () => {
      if (timer) {
        stop();
        return;
      }
      if (Number(slider.value) >= last) slider.value = first;
      play.textContent = play.dataset.stop || 'Pause';
      timer = setInterval(() => {
        slider.value = Math.min(last, Number(slider.value) + 1);
        paint();
        if (Number(slider.value) >= last) stop();
      }, 90);
    });
  }
  paint();
  return {
    get year() {
      return Number(slider.value);
    },
    redraw: paint,
  };
}
