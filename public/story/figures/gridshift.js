// Chapter 6, first figure. The stations stay put and the grid slides under
// them: which boxes count as "observed" depends on where the lines fall.

import { regional } from '../projection.js';
import { fill, readPalette } from '../stepper.js';
import { createMap, landRings } from '../worldmap.js';

const radians = (degrees) => (degrees * Math.PI) / 180;

export async function gridShift(figure, { load }) {
  const [story, stations, land] = await Promise.all([load('story'), load('stations'), load('land')]);
  const patch = story.grid_patch;
  const size = patch.box_size;
  const rings = landRings(land);
  const east = figure.querySelector('#shift-east');
  const north = figure.querySelector('#shift-north');
  const outputs = { east: figure.querySelector('#shift-east-value'), north: figure.querySelector('#shift-north-value') };
  const map = createMap(figure.querySelector('.stage'), regional(patch), { label: figure.dataset.label });

  // The stations that reported in the chosen decade, in the frame and a box's width around it.
  const bit = (patch.decade - stations.first_decade) / 10;
  const points = [];
  for (let i = 0; i < stations.count; i++) {
    if (!((stations.decades[i] >> bit) & 1)) continue;
    const lat = stations.lat[i] / 100;
    const lon = stations.lon[i] / 100;
    if (lat < patch.south - size || lat > patch.north + size || lon < patch.west - size || lon > patch.east + size) continue;
    points.push([lon, lat]);
  }

  /** Every box of a grid moved by (dx, dy) that overlaps the frame, with whether a station lies in it. */
  const boxes = (dx, dy) => {
    const firstWest = patch.west + dx - (dx > 0 ? size : 0);
    const firstSouth = patch.south + dy - (dy > 0 ? size : 0);
    const columns = Math.ceil((patch.east - firstWest) / size);
    const rows = Math.ceil((patch.north - firstSouth) / size);
    const occupied = new Set();
    for (const [lon, lat] of points) {
      occupied.add(`${Math.floor((lon - firstWest) / size)},${Math.floor((lat - firstSouth) / size)}`);
    }
    const list = [];
    for (let column = 0; column < columns; column++) {
      for (let row = 0; row < rows; row++) {
        const west = firstWest + column * size;
        const south = firstSouth + row * size;
        // The part of the box inside the frame, and that part's true area (up to a constant).
        const inside = {
          west: Math.max(west, patch.west), east: Math.min(west + size, patch.east),
          south: Math.max(south, patch.south), north: Math.min(south + size, patch.north),
        };
        const area = (inside.east - inside.west) * (Math.sin(radians(inside.north)) - Math.sin(radians(inside.south)));
        list.push({ west, south, inside, area, observed: occupied.has(`${column},${row}`) });
      }
    }
    return list;
  };
  const observedShare = (list) => {
    const all = list.reduce((sum, box) => sum + box.area, 0);
    return (100 * list.filter((box) => box.observed).reduce((sum, box) => sum + box.area, 0)) / all;
  };

  // The same question for every position the two sliders can reach.
  const positions = [];
  for (let dx = Number(east.min); dx <= Number(east.max); dx += Number(east.step)) {
    for (let dy = Number(north.min); dy <= Number(north.max); dy += Number(north.step)) positions.push(observedShare(boxes(dx, dy)));
  }
  const percent = (value) => `${Math.round(value)}%`;

  const draw = () => {
    const theme = readPalette();
    const dx = Number(east.value);
    const dy = Number(north.value);
    outputs.east.textContent = `${dx}°`;
    outputs.north.textContent = `${dy}°`;
    const list = boxes(dx, dy);
    map.show(({ ctx, place, land: drawLand, frame, clip }) => {
      ctx.save();
      clip();
      drawLand(rings, { fill: theme.map.land });
      for (const box of list) {
        const [x0, y0] = place(box.west, box.south + size);
        const [x1, y1] = place(box.west + size, box.south);
        if (box.observed) {
          ctx.fillStyle = theme.sequence[1];
          ctx.globalAlpha = 0.6;
          ctx.fillRect(x0 + 1, y0 + 1, x1 - x0 - 2, y1 - y0 - 2);
          ctx.globalAlpha = 1;
        } else {
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = theme.secondary;
          ctx.lineWidth = 1;
          ctx.strokeRect(x0 + 3.5, y0 + 3.5, x1 - x0 - 7, y1 - y0 - 7);
          ctx.setLineDash([]);
        }
        ctx.strokeStyle = theme.axis;
        ctx.lineWidth = 1;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
      drawLand(rings, { stroke: theme.map.coast });
      ctx.fillStyle = theme.mark;
      for (const [lon, lat] of points) {
        const [x, y] = place(lon, lat);
        ctx.beginPath();
        ctx.arc(x, y, 2.6, 0, 2 * Math.PI);
        ctx.fill();
      }
      ctx.restore();
      frame(theme.axis);
    });
    fill(figure, {
      observed: percent(observedShare(list)),
      fewest: percent(Math.min(...positions)),
      most: percent(Math.max(...positions)),
    });
  };
  east.addEventListener('input', draw);
  north.addEventListener('input', draw);
  draw();
  return { redraw: draw };
}
