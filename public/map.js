// The grid-box map: one square per 5° x 5° box, coloured on a diverging scale,
// over a plain outline of the land. Longitude is x and minus latitude is y, so
// the boxes stay square and need no projection maths.
//
// update() takes a "model":
//   lat, lon   centre of every land box
//   values     one number per box, or null where there is nothing to show;
//              a box with nothing is hatched, so that "no data" is never
//              mistaken for the plain grey of "close to zero"
//   edges      five rising thresholds: the half-width of the neutral middle
//              bin, then the upper edge of the first four steps on each side
//   land       SVG path of the land outline
//   describe   (boxIndex) => { title, lines: [text] } for the readout
//   label      accessible name for the whole picture

import { svgElement } from './chart.js';
import { isNumber } from './stats.js';

const BOX = 5;
const GAP = 0.18;

/** Which colour step a value falls in: 0 is the neutral middle, then ±1 to ±5. */
export function binIndex(value, edges) {
  const size = Math.abs(value);
  if (size <= edges[0]) return 0;
  let step = 1;
  while (step < edges.length && size > edges[step]) step++;
  return value < 0 ? -step : step;
}

export function binColor(value, edges, palette) {
  const index = binIndex(value, edges);
  if (index === 0) return palette.middle;
  return index < 0 ? palette.cool[-index - 1] : palette.warm[index - 1];
}

const latitudeText = (lat) => `${Math.abs(lat)}°${lat >= 0 ? 'N' : 'S'}`;
const longitudeText = (lon) => `${Math.abs(lon)}°${lon >= 0 ? 'E' : 'W'}`;

/** "40–45°N, 105–100°W" for the box centred on (lat, lon). */
export function boxName(lat, lon) {
  const half = BOX / 2;
  const south = lat - half;
  const north = lat + half;
  const west = lon - half;
  const east = lon + half;
  const latRange = south >= 0 || north <= 0
    ? `${Math.min(Math.abs(south), Math.abs(north))}–${Math.max(Math.abs(south), Math.abs(north))}°${north > 0 ? 'N' : 'S'}`
    : `${latitudeText(south)}–${latitudeText(north)}`;
  const lonRange = west >= 0 || east <= 0
    ? `${Math.min(Math.abs(west), Math.abs(east))}–${Math.max(Math.abs(west), Math.abs(east))}°${east > 0 ? 'E' : 'W'}`
    : `${longitudeText(west)}–${longitudeText(east)}`;
  return `${latRange}, ${lonRange}`;
}

export function createMap(container) {
  const svg = svgElement('svg', { viewBox: '-180 -90 360 180', tabindex: 0, role: 'group' });
  // Thin diagonal lines for a box with no data. Ids are per map, since a page can hold several.
  const hatchId = `hatch-${Math.random().toString(36).slice(2, 8)}`;
  const hatch = svgElement('pattern', {
    id: hatchId, width: 1.25, height: 1.25, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)',
  }, svgElement('defs', {}, svg));
  const hatchLine = svgElement('line', { x1: 0.625, x2: 0.625, y1: 0, y2: 1.25, 'stroke-width': 0.32 }, hatch);
  const landShape = svgElement('path', {}, svg);
  const boxLayer = svgElement('g', {}, svg);
  const coast = svgElement('path', { fill: 'none', 'stroke-width': 1, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' }, svg);
  const marker = svgElement('rect', {
    width: BOX, height: BOX, fill: 'none', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', visibility: 'hidden',
  }, svg);
  container.appendChild(svg);

  const tooltip = document.createElement('div');
  tooltip.className = 'tooltip';
  tooltip.hidden = true;
  container.appendChild(tooltip);

  const announcer = document.createElement('p');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('aria-live', 'polite');
  container.appendChild(announcer);

  let model = null;
  let boxes = [];
  let byPosition = new Map();
  let active = null;
  let drawnLand = null;

  const positionKey = (lat, lon) => `${lat},${lon}`;

  function buildBoxes() {
    boxLayer.replaceChildren();
    byPosition = new Map();
    boxes = model.lat.map((lat, i) => {
      const lon = model.lon[i];
      byPosition.set(positionKey(lat, lon), i);
      return svgElement('rect', {
        x: lon - BOX / 2 + GAP / 2,
        y: -lat - BOX / 2 + GAP / 2,
        width: BOX - GAP,
        height: BOX - GAP,
      }, boxLayer);
    });
  }

  function hideReadout() {
    active = null;
    tooltip.hidden = true;
    marker.setAttribute('visibility', 'hidden');
  }

  function showBox(index, announce) {
    active = index;
    const lat = model.lat[index];
    const lon = model.lon[index];
    marker.setAttribute('x', lon - BOX / 2);
    marker.setAttribute('y', -lat - BOX / 2);
    marker.setAttribute('visibility', 'visible');

    const { title, lines } = model.describe(index);
    const heading = document.createElement('div');
    heading.className = 'tooltip-title';
    heading.textContent = title;
    tooltip.replaceChildren(heading);
    for (const text of lines) {
      const line = document.createElement('div');
      line.textContent = text;
      tooltip.appendChild(line);
    }

    tooltip.hidden = false;
    const scale = container.clientWidth / 360;
    const x = (lon + 180) * scale;
    const y = (90 - lat) * scale;
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const offset = (BOX / 2) * scale + 10;
    let left = x + offset;
    if (left + width > container.clientWidth) left = x - offset - width;
    left = Math.max(0, Math.min(container.clientWidth - width, left));
    const top = Math.max(0, Math.min(container.clientHeight - height, y - height / 2));
    tooltip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;

    if (announce) announcer.textContent = `${title}: ${lines.join('; ')}`;
  }

  function boxFromPointer(event) {
    const bounds = svg.getBoundingClientRect();
    const lon = ((event.clientX - bounds.left) / bounds.width) * 360 - 180;
    const lat = 90 - ((event.clientY - bounds.top) / bounds.height) * 180;
    const centre = (value) => Math.floor(value / BOX) * BOX + BOX / 2;
    const index = byPosition.get(positionKey(centre(lat), centre(lon)));
    return index === undefined ? null : index;
  }

  function onPointer(event) {
    if (!model) return;
    const index = boxFromPointer(event);
    if (index === null) hideReadout();
    else if (index !== active) showBox(index, false);
  }

  /** Nearest land box in a direction, wrapping round the globe east and west. */
  function neighbour(index, dLat, dLon) {
    let lat = model.lat[index];
    let lon = model.lon[index];
    for (let hop = 0; hop < 72; hop++) {
      lat += dLat * BOX;
      lon += dLon * BOX;
      if (lon > 180) lon -= 360;
      if (lon < -180) lon += 360;
      if (lat > 90 || lat < -90) return index;
      const found = byPosition.get(positionKey(lat, lon));
      if (found !== undefined) return found;
    }
    return index;
  }

  svg.addEventListener('pointermove', onPointer);
  svg.addEventListener('pointerdown', onPointer);
  svg.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') hideReadout();
  });
  svg.addEventListener('blur', hideReadout);
  svg.addEventListener('keydown', (event) => {
    if (!model) return;
    const moves = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (event.key === 'Escape') {
      hideReadout();
      return;
    }
    if (!moves[event.key]) return;
    event.preventDefault();
    if (active === null) {
      // Start from the first box that has a value, so the first press says something.
      const first = model.values.findIndex(isNumber);
      showBox(first === -1 ? 0 : first, true);
      return;
    }
    showBox(neighbour(active, ...moves[event.key]), true);
  });

  return {
    update(nextModel, theme) {
      const rebuild = !model || model.lat !== nextModel.lat;
      model = nextModel;
      if (rebuild) buildBoxes();
      if (drawnLand !== model.land) {
        landShape.setAttribute('d', model.land);
        coast.setAttribute('d', model.land);
        drawnLand = model.land;
      }
      landShape.setAttribute('fill', theme.map.land);
      hatchLine.setAttribute('stroke', theme.map.missing);
      // Keep the stripes about four pixels apart on screen, so they still read as stripes on a phone.
      const period = Math.min(2.5, Math.max(1.25, (4 * 360) / Math.max(1, container.clientWidth)));
      for (const name of ['width', 'height']) hatch.setAttribute(name, period);
      for (const name of ['x1', 'x2']) hatchLine.setAttribute(name, period / 2);
      hatchLine.setAttribute('y2', period);
      hatchLine.setAttribute('stroke-width', period * 0.26);
      coast.setAttribute('stroke', theme.map.coast);
      marker.setAttribute('stroke', theme.ink);
      svg.setAttribute('aria-label', `${model.label} Use the arrow keys to move from box to box.`);
      boxes.forEach((box, i) => {
        const value = model.values[i];
        box.setAttribute('fill', isNumber(value) ? binColor(value, model.edges, theme.map) : `url(#${hatchId})`);
      });
      if (active !== null) showBox(active, false);
    },
  };
}
