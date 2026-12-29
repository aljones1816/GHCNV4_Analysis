// A grid of years across and bands of latitude down, each cell shaded by a
// percentage on a one-hue scale. Used for coverage: how much of each band of
// latitude had data in each year.
//
// update() takes a "model":
//   years      the years, left to right
//   bands      [{ south, north }] from south to north; drawn north at the top
//   values     values[yearIndex][bandIndex]: a percentage, or null where the
//              band holds none of the surface in question
//   label      accessible name for the whole picture
//   describe   (yearIndex, bandIndex) => { title, lines: [text] } for the readout

import { svgElement } from './chart.js';
import { isNumber } from './stats.js';

const FONT = 'Archivo, system-ui, -apple-system, "Segoe UI", sans-serif';

/** Which of five steps a percentage falls in: 0 for none at all, then 1 to 5. */
export function coverageStep(percent) {
  if (!isNumber(percent) || percent <= 0) return 0;
  return Math.min(5, Math.ceil(percent / 20));
}

const latitudeText = (lat) => (lat === 0 ? 'Equator' : `${Math.abs(lat)}°${lat > 0 ? 'N' : 'S'}`);

export function bandName({ south, north }) {
  if (south >= 0) return `${south}–${north}°N`;
  if (north <= 0) return `${-north}–${-south}°S`;
  return `${-south}°S–${north}°N`;
}

export function createHeat(container) {
  const svg = svgElement('svg', { tabindex: 0, role: 'group' });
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
  let theme = null;
  let layout = null;
  let marker = null;
  let active = null;

  function render() {
    if (!model) return;
    const width = Math.max(280, Math.round(container.clientWidth));
    const height = Math.round(Math.min(300, Math.max(190, width * 0.3)));
    const plot = { left: 46, right: width - 14, top: 6, bottom: height - 26 };
    const cellWidth = (plot.right - plot.left) / model.years.length;
    const cellHeight = (plot.bottom - plot.top) / model.bands.length;
    layout = { width, height, plot, cellWidth, cellHeight };
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('aria-label', `${model.label} Use the arrow keys to move between years and latitudes.`);

    const hatchId = `heat-hatch-${Math.random().toString(36).slice(2, 8)}`;
    const pattern = svgElement('pattern', {
      id: hatchId, width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)',
    }, svgElement('defs', {}, svg));
    svgElement('line', { x1: 2.5, x2: 2.5, y1: 0, y2: 5, stroke: theme.map.missing, 'stroke-width': 1.2 }, pattern);

    const text = { 'font-family': FONT, 'font-size': 12, fill: theme.secondary };
    const rowTop = (band) => plot.top + (model.bands.length - 1 - band) * cellHeight;

    // One row per band; runs of years in the same step are drawn as one rectangle.
    model.bands.forEach((_, band) => {
      const steps = model.values.map((year) => (year[band] === null ? -1 : coverageStep(year[band])));
      let start = 0;
      for (let i = 1; i <= steps.length; i++) {
        if (i < steps.length && steps[i] === steps[start]) continue;
        const step = steps[start];
        if (step !== 0) {
          svgElement('rect', {
            x: (plot.left + start * cellWidth).toFixed(2),
            y: (rowTop(band) + 0.5).toFixed(2),
            width: ((i - start) * cellWidth + 0.3).toFixed(2),
            height: Math.max(1, cellHeight - 1).toFixed(2),
            fill: step === -1 ? `url(#${hatchId})` : theme.sequence[step - 1],
          }, svg);
        }
        start = i;
      }
    });

    // Latitude labels every 30°, and the equator as a line.
    const south = model.bands[0].south;
    const north = model.bands[model.bands.length - 1].north;
    const yOf = (lat) => plot.bottom - ((lat - south) / (north - south)) * (plot.bottom - plot.top);
    for (let lat = Math.ceil(south / 30) * 30; lat <= north; lat += 30) {
      const label = svgElement('text', {
        ...text, x: plot.left - 8, y: yOf(lat), 'text-anchor': 'end',
        'dominant-baseline': lat === north ? 'hanging' : lat === south ? 'alphabetic' : 'central',
      }, svg);
      label.textContent = lat === 0 ? '0°' : latitudeText(lat);
      if (lat === 0) svgElement('line', { x1: plot.left, x2: plot.right, y1: yOf(0), y2: yOf(0), stroke: theme.axis, 'stroke-width': 1 }, svg);
    }

    svgElement('line', { x1: plot.left, x2: plot.right, y1: plot.bottom, y2: plot.bottom, stroke: theme.axis, 'stroke-width': 1 }, svg);
    const first = model.years[0];
    const last = model.years[model.years.length - 1];
    const maxLabels = Math.max(2, Math.floor((plot.right - plot.left) / 58));
    const stride = [1, 2, 5, 10, 20, 25, 50].find((step) => (last - first) / step + 1 <= maxLabels) || 50;
    for (let year = Math.ceil(first / stride) * stride; year <= last; year += stride) {
      const x = plot.left + (year - first + 0.5) * cellWidth;
      svgElement('line', { x1: x, x2: x, y1: plot.bottom, y2: plot.bottom + 4, stroke: theme.axis, 'stroke-width': 1 }, svg);
      const label = svgElement('text', { ...text, x, y: plot.bottom + 17, 'text-anchor': 'middle' }, svg);
      label.textContent = String(year);
    }

    marker = svgElement('rect', {
      width: Math.max(3, cellWidth), height: cellHeight, fill: 'none', stroke: theme.ink, 'stroke-width': 2, visibility: 'hidden',
    }, svg);
    if (active && active.year < model.years.length) show(active.year, active.band, false);
    else hide();
  }

  function hide() {
    active = null;
    tooltip.hidden = true;
    if (marker) marker.setAttribute('visibility', 'hidden');
  }

  function show(year, band, announce) {
    active = { year, band };
    const { plot, cellWidth, cellHeight, width } = layout;
    const x = plot.left + year * cellWidth;
    const y = plot.top + (model.bands.length - 1 - band) * cellHeight;
    marker.setAttribute('x', x - (Math.max(3, cellWidth) - cellWidth) / 2);
    marker.setAttribute('y', y);
    marker.setAttribute('visibility', 'visible');

    const { title, lines } = model.describe(year, band);
    const heading = document.createElement('div');
    heading.className = 'tooltip-title';
    heading.textContent = title;
    tooltip.replaceChildren(heading);
    for (const line of lines) {
      const row = document.createElement('div');
      row.textContent = line;
      tooltip.appendChild(row);
    }
    tooltip.hidden = false;
    const scale = container.clientWidth / width;
    let left = (x + cellWidth) * scale + 10;
    if (left + tooltip.offsetWidth > container.clientWidth) left = x * scale - 10 - tooltip.offsetWidth;
    left = Math.max(0, Math.min(container.clientWidth - tooltip.offsetWidth, left));
    const top = Math.max(0, Math.min(container.clientHeight - tooltip.offsetHeight, y * scale - tooltip.offsetHeight / 2));
    tooltip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    if (announce) announcer.textContent = `${title}: ${lines.join('; ')}`;
  }

  function onPointer(event) {
    if (!model) return;
    const bounds = svg.getBoundingClientRect();
    const { plot, cellWidth, cellHeight, width } = layout;
    const x = ((event.clientX - bounds.left) / bounds.width) * width;
    const y = ((event.clientY - bounds.top) / bounds.height) * layout.height;
    const year = Math.floor((x - plot.left) / cellWidth);
    const band = model.bands.length - 1 - Math.floor((y - plot.top) / cellHeight);
    if (year < 0 || year >= model.years.length || band < 0 || band >= model.bands.length) hide();
    else show(year, band, false);
  }

  svg.addEventListener('pointermove', onPointer);
  svg.addEventListener('pointerdown', onPointer);
  svg.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') hide();
  });
  svg.addEventListener('blur', hide);
  svg.addEventListener('keydown', (event) => {
    if (!model) return;
    if (event.key === 'Escape') {
      hide();
      return;
    }
    const moves = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    if (!moves[event.key]) return;
    event.preventDefault();
    const from = active || { year: model.years.length - 1, band: Math.floor(model.bands.length / 2) };
    const [dYear, dBand] = active ? moves[event.key] : [0, 0];
    show(
      Math.max(0, Math.min(model.years.length - 1, from.year + dYear)),
      Math.max(0, Math.min(model.bands.length - 1, from.band + dBand)),
      true,
    );
  });

  let lastWidth = 0;
  new ResizeObserver(() => {
    const width = Math.round(container.clientWidth);
    if (model && width !== lastWidth) {
      lastWidth = width;
      render();
    }
  }).observe(container);

  return {
    update(nextModel, nextTheme) {
      model = nextModel;
      theme = nextTheme;
      lastWidth = Math.round(container.clientWidth);
      render();
    },
  };
}
