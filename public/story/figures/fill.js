// Chapter 6, last figure. The land grid for one year, with its empty boxes
// either left empty or estimated from the observed boxes around them. Three
// kinds of box are kept apart: observed, estimated, and out of reach.

import { binColor } from '../../map.js';
import { parseRow, regionParts, regionalMean } from '../../gridmath.js';
import { isNumber } from '../../stats.js';
import { boxNeighbours, fillField, MAX_NEIGHBOURS, RADIUS_KM } from '../estimate.js';
import { equalEarth } from '../projection.js';
import { fill, readPalette, signed, whole } from '../stepper.js';
import { createMap, drawScale, hatch, landRings } from '../worldmap.js';

// Colour steps for a yearly anomaly in a box, in °C.
const EDGES = [0.2, 0.5, 1, 1.5, 2.5];
const PREFERRED_YEAR = 1925;
const SERIES = 'adjusted';

export async function fillGaps(figure, { load }) {
  const [grid, land] = await Promise.all([load('grid'), load('land')]);
  const rings = landRings(land);
  const map = createMap(figure.querySelector('.stage'), equalEarth(), { label: figure.dataset.label });
  const slider = figure.querySelector('#fill-year');
  const output = figure.querySelector('#fill-year-value');
  const modes = [...figure.querySelectorAll('[data-mode]')];
  const reaches = [...figure.querySelectorAll('[data-reach]')];
  const lastYear = grid.first_year + grid.years - 1;
  slider.min = grid.first_year;
  slider.max = lastYear;
  slider.value = Math.min(lastYear, Math.max(grid.first_year, PREFERRED_YEAR));

  const half = grid.box_size / 2;
  const parts = regionParts(grid.lat, grid.weight, { byHemisphere: true });
  const whole_area = grid.weight.reduce((sum, value) => sum + value, 0);
  const fields = new Map();
  const field = (year) => {
    if (!fields.has(year)) fields.set(year, parseRow(grid[SERIES][year - grid.first_year]));
    return fields.get(year);
  };
  // The neighbours of every box out to the longest reach; a shorter reach uses the nearer part of the same lists.
  const neighbours = boxNeighbours(grid.lat, grid.lon, RADIUS_KM);
  let mode = 'fill';
  let reach = RADIUS_KM;

  const draw = () => {
    const theme = readPalette();
    const year = Number(slider.value);
    output.textContent = year;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
    for (const button of reaches) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.reach) === reach));
      button.disabled = mode !== 'fill';
    }
    const observed = field(year);
    const { field: filled, estimated } = fillField(observed, grid.weight, neighbours, { reachKm: reach, most: MAX_NEIGHBOURS });
    const shown = mode === 'fill' ? filled : observed;

    map.show(({ ctx, land: drawLand, frame, box, clipToLand }) => {
      drawLand(rings, { fill: theme.map.land });
      const lines = hatch(ctx, theme.estimate, 4);
      // Each box is drawn only where it is land, which is the part its value describes.
      ctx.save();
      clipToLand(rings);
      for (let i = 0; i < grid.lat.length; i++) {
        if (!(grid.weight[i] > 0)) continue;
        box(grid.lat[i] - half, grid.lon[i] - half, grid.box_size);
        if (isNumber(shown[i])) {
          ctx.fillStyle = binColor(shown[i], EDGES, theme.map);
          ctx.fill();
          if (estimated[i] && mode === 'fill') {
            ctx.fillStyle = lines;
            ctx.fill();
          }
        } else {
          ctx.fillStyle = theme.map.missing;
          ctx.fill();
        }
        ctx.strokeStyle = theme.page;
        ctx.lineWidth = 0.5;
        ctx.stroke();
      }
      ctx.restore();
      drawLand(rings, { stroke: theme.map.coast, lineWidth: 0.6 });
      frame(theme.axis);
    });
    drawScale(figure.querySelector('[data-role="scale"]'), [...[...theme.map.cool].reverse(), theme.map.middle, ...theme.map.warm],
      [`\u2212${EDGES[EDGES.length - 1]}`, `+${EDGES[EDGES.length - 1]}`], '\u00a0°C');

    const share = (test) => (100 * grid.weight.reduce((sum, weight, i) => sum + (test(i) ? weight : 0), 0)) / whole_area;
    const observedShare = share((i) => isNumber(observed[i]));
    const estimatedShare = share((i) => estimated[i]);
    const percent = (value) => `${Math.round(value)}%`;
    const meanOf = (values) => {
      const value = regionalMean(values, parts);
      return value === null ? 'not defined' : signed(value, 2);
    };
    fill(figure, {
      year,
      radius: `${whole(reach)} km`,
      'observed-share': percent(observedShare),
      'estimated-share': percent(estimatedShare),
      'unknown-share': percent(Math.max(0, 100 - Math.round(observedShare) - Math.round(estimatedShare))),
      'mean-observed': meanOf(observed),
      'mean-filled': meanOf(filled),
    });
  };

  slider.addEventListener('input', draw);
  for (const button of modes) {
    button.addEventListener('click', () => {
      mode = button.dataset.mode;
      draw();
    });
  }
  for (const button of reaches) {
    button.addEventListener('click', () => {
      reach = Number(button.dataset.reach);
      draw();
    });
  }
  draw();
  return { redraw: draw };
}
