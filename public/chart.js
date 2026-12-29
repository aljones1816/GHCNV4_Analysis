// A small SVG line-chart renderer shared by the figures and by the PNG export.
//
// A "model" describes one chart:
//   xs      evenly spaced x positions, in years (a month sits at year + a fraction)
//   labels  what the readout calls each point: "1998" or "Mar 1998"
//   domain  [first, last] extent of the x axis, in years
//   layers  lines to draw: { id, color, kind: 'annual' | 'smooth' | 'trend', values, faded };
//           `thin` and `dashed` set a supporting line apart from the ones carrying the story
//   bands   shaded ranges behind the lines: { color, low, high }; `opacity` makes one stronger,
//           and `xs` gives one its own x positions where the model's are too coarse
//   rows    what the hover readout lists: { id, name, color, values }; a row can carry
//           its own `format`, and `mark: false` for a value that has no place on the y axis
//   symmetric / minHalfRange   centre the y axis on zero (used by the difference chart)
//   zeroBased   start the y axis at zero (counts and percentages)
//   range       [low, high] to hold the y axis still while the lines move
//   spans       shaded stretches of years behind the lines: { from, to, label }
//   events      a dashed line at one moment: { at, label }
//   notes       a few words beside a line, in data coordinates: { x, y, text },
//               or above it at the value `over`, joined to the point by a thin line
//   marks       a dot picking out one point, in data coordinates: { x, y, color }
//   format      turns a value into readout text; defaults to signed degrees
//   tickFormat  turns an axis tick into text; defaults to plain numbers
//   pointNoun   "year" or "month", for the keyboard instructions

import { isNumber, niceTicks } from './stats.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MINUS = '\u2212';
const FONT = 'Archivo, system-ui, -apple-system, "Segoe UI", sans-serif';

export function svgElement(name, attributes = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (parent) parent.appendChild(node);
  return node;
}

export function formatNumber(value, decimals = 2, { sign = false } = {}) {
  if (!isNumber(value)) return '';
  const fixed = Math.abs(value).toFixed(decimals);
  const isZero = Number(fixed) === 0;
  if (value < 0 && !isZero) return MINUS + fixed;
  return sign && !isZero ? '+' + fixed : fixed;
}

/** Read the colour roles the stylesheet defines for the current theme. */
export function readTheme() {
  const style = getComputedStyle(document.documentElement);
  const role = (name) => style.getPropertyValue(name).trim();
  return {
    page: role('--page'),
    surface: role('--surface'),
    ink: role('--ink'),
    secondary: role('--ink-secondary'),
    grid: role('--grid'),
    axis: role('--axis'),
    series: {
      raw: role('--series-raw'),
      adjusted: role('--series-adjusted'),
      giss: role('--series-giss'),
      crutem: role('--series-crutem'),
    },
    map: {
      land: role('--map-land'),
      coast: role('--map-coast'),
      middle: role('--map-middle'),
      cool: [1, 2, 3, 4, 5].map((step) => role(`--map-cool-${step}`)),
      warm: [1, 2, 3, 4, 5].map((step) => role(`--map-warm-${step}`)),
    },
  };
}

const degrees = (value) => `${formatNumber(value, 2, { sign: true })} °C`;

function yearTicks(firstYear, lastYear, plotWidth) {
  const maxLabels = Math.max(2, Math.floor(plotWidth / 58));
  const step = [1, 2, 5, 10, 20, 25, 50].find((s) => (lastYear - firstYear) / s + 1 <= maxLabels) || 50;
  const ticks = [];
  for (let year = Math.ceil(firstYear / step) * step; year <= lastYear; year += step) ticks.push(year);
  return ticks;
}

function valueDomain(model) {
  let low = Infinity;
  let high = -Infinity;
  const lists = model.layers.map((layer) => layer.values);
  for (const band of model.bands || []) lists.push(band.low, band.high);
  for (const values of lists) {
    for (const value of values) {
      if (!isNumber(value)) continue;
      if (value < low) low = value;
      if (value > high) high = value;
    }
  }
  if (low === Infinity) {
    low = -1;
    high = 1;
  }
  if (model.range) return niceTicks(model.range[0], model.range[1], 6);
  if (model.zeroBased) return niceTicks(0, Math.max(high, 1) * 1.04, 5);
  if (model.symmetric) {
    const half = Math.max(Math.abs(low), Math.abs(high), model.minHalfRange || 0);
    low = -half;
    high = half;
  }
  const padding = (high - low || 1) * 0.06;
  return niceTicks(low - padding, high + padding, 6);
}

function linePath(xs, values, x, y) {
  let path = '';
  let penDown = false;
  values.forEach((value, i) => {
    if (!isNumber(value)) {
      penDown = false;
      return;
    }
    path += `${penDown ? 'L' : 'M'}${x(xs[i]).toFixed(1)},${y(value).toFixed(1)}`;
    penDown = true;
  });
  return path;
}

/** Closed outline of the area between two series, one piece per unbroken run. */
function bandPath(xs, low, high, x, y) {
  let path = '';
  let run = [];
  const close = () => {
    if (run.length > 1) {
      const top = run.map((i) => `${x(xs[i]).toFixed(1)},${y(high[i]).toFixed(1)}`);
      const bottom = run.reverse().map((i) => `${x(xs[i]).toFixed(1)},${y(low[i]).toFixed(1)}`);
      path += `M${top.join('L')}L${bottom.join('L')}Z`;
    }
    run = [];
  };
  xs.forEach((_, i) => {
    if (isNumber(low[i]) && isNumber(high[i])) run.push(i);
    else close();
  });
  close();
  return path;
}

/**
 * Draw the chart into `parent` (an <svg> or <g>) at the given size.
 * Returns the scales so a hover layer can be placed on top.
 */
export function drawChart(parent, model, { width, height, scale = 1 }, theme) {
  const margin = { top: 10 * scale, right: 14 * scale, bottom: 26 * scale, left: 46 * scale };
  const plot = {
    left: margin.left,
    right: width - margin.right,
    top: margin.top,
    bottom: height - margin.bottom,
  };
  const [firstYear, lastYear] = model.domain;
  const { ticks, decimals } = valueDomain(model);
  const yLow = ticks[0];
  const yHigh = ticks[ticks.length - 1];
  const tickText = model.tickFormat || ((tick) => formatNumber(tick, decimals));

  const x = (year) => plot.left + ((year - firstYear) / Math.max(1e-9, lastYear - firstYear)) * (plot.right - plot.left);
  const y = (value) => plot.bottom - ((value - yLow) / (yHigh - yLow)) * (plot.bottom - plot.top);

  const text = { 'font-family': FONT, 'font-size': 12 * scale, fill: theme.secondary };

  // Shaded stretches of years go underneath everything, gridlines included.
  for (const span of model.spans || []) {
    const left = Math.max(plot.left, x(span.from));
    const right = Math.min(plot.right, x(span.to));
    if (right <= left) continue;
    svgElement('rect', {
      x: left, y: plot.top, width: right - left, height: plot.bottom - plot.top, fill: theme.ink, 'fill-opacity': 0.07,
    }, parent);
    if (span.label) {
      const label = svgElement('text', { ...text, x: left + 5 * scale, y: plot.top + 14 * scale }, parent);
      label.textContent = span.label;
    }
  }

  // Horizontal gridlines and value labels; the zero line reads as the baseline.
  for (const tick of ticks) {
    const isZero = Math.abs(tick) < 1e-9;
    svgElement('line', {
      x1: plot.left, x2: plot.right, y1: y(tick), y2: y(tick),
      stroke: isZero ? theme.axis : theme.grid, 'stroke-width': 1,
    }, parent);
    const label = svgElement('text', { ...text, x: plot.left - 8 * scale, y: y(tick), 'text-anchor': 'end', 'dominant-baseline': 'central' }, parent);
    label.textContent = tickText(tick);
  }

  // Year labels along the bottom edge.
  svgElement('line', { x1: plot.left, x2: plot.right, y1: plot.bottom, y2: plot.bottom, stroke: theme.axis, 'stroke-width': 1 }, parent);
  for (const year of yearTicks(Math.ceil(firstYear), Math.floor(lastYear), (plot.right - plot.left) / scale)) {
    svgElement('line', { x1: x(year), x2: x(year), y1: plot.bottom, y2: plot.bottom + 4 * scale, stroke: theme.axis, 'stroke-width': 1 }, parent);
    const anchor = x(year) > plot.right - 16 ? 'end' : x(year) < plot.left + 16 ? 'start' : 'middle';
    const label = svgElement('text', { ...text, x: x(year), y: plot.bottom + 17 * scale, 'text-anchor': anchor }, parent);
    label.textContent = String(year);
  }

  // An uncertainty band is a wash of its line's colour, behind everything else.
  for (const band of model.bands || []) {
    const d = bandPath(band.xs || model.xs, band.low, band.high, x, y);
    if (d) svgElement('path', { d, fill: band.color, 'fill-opacity': band.opacity ?? 0.18, stroke: 'none' }, parent);
  }

  // Lines, back to front: faded annual values, then trends, then the lines carrying the story.
  const order = { faded: 0, trend: 1, smooth: 2, annual: 2 };
  const layers = [...model.layers].sort(
    (a, b) => order[a.faded ? 'faded' : a.kind] - order[b.faded ? 'faded' : b.kind],
  );
  for (const layer of layers) {
    const attributes = {
      d: linePath(model.xs, layer.values, x, y),
      fill: 'none',
      stroke: layer.color,
      'stroke-width': 2 * scale,
      'stroke-linejoin': 'round',
      'stroke-linecap': 'round',
    };
    if (layer.faded) {
      attributes['stroke-width'] = scale;
      attributes['stroke-opacity'] = 0.45;
    }
    if (layer.kind === 'trend') {
      attributes['stroke-width'] = 1.5 * scale;
      attributes['stroke-dasharray'] = `${6 * scale} ${4 * scale}`;
      attributes['stroke-linecap'] = 'butt';
    }
    if (layer.thin) {
      attributes['stroke-width'] = 1.25 * scale;
      attributes['stroke-opacity'] = 0.9;
    }
    if (layer.dashed) {
      attributes['stroke-width'] = 1.5 * scale;
      attributes['stroke-dasharray'] = `${5 * scale} ${4 * scale}`;
      attributes['stroke-linecap'] = 'butt';
    }
    if (attributes.d) svgElement('path', attributes, parent);
  }

  // A moment something happened: a dashed line the full height of the plot, named at the top.
  for (const event of model.events || []) {
    const at = x(event.at);
    if (at < plot.left || at > plot.right) continue;
    svgElement('line', {
      x1: at, x2: at, y1: plot.top, y2: plot.bottom,
      stroke: theme.secondary, 'stroke-width': scale, 'stroke-dasharray': `${3 * scale} ${3 * scale}`,
    }, parent);
    // The name goes to the right of the line where it fits, clear of anything written at the left edge.
    const onRight = plot.right - at >= event.label.length * 6.5 * scale;
    const label = svgElement('text', {
      ...text, x: at + (onRight ? 6 : -6) * scale, y: plot.top + 14 * scale, 'text-anchor': onRight ? 'start' : 'end',
    }, parent);
    label.textContent = event.label;
  }

  for (const mark of model.marks || []) {
    svgElement('circle', {
      cx: x(mark.x), cy: y(mark.y), r: 4 * scale, fill: mark.color, stroke: theme.surface, 'stroke-width': 2 * scale,
    }, parent);
  }

  for (const note of model.notes || []) {
    // A note sits just right of its point, or, given `over`, is centred above
    // the point at that value with a thin line down to it.
    const above = isNumber(note.over);
    if (above) {
      svgElement('line', {
        x1: x(note.x), x2: x(note.x), y1: y(note.y) - 7 * scale, y2: y(note.over) + 5 * scale, stroke: theme.axis, 'stroke-width': scale,
      }, parent);
    }
    const label = svgElement('text', {
      ...text,
      x: x(note.x) + (above ? 0 : 4 * scale),
      y: y(above ? note.over : note.y) - (above ? 0 : 7 * scale),
      ...(above ? { 'text-anchor': 'middle' } : {}),
    }, parent);
    label.textContent = note.text;
  }

  return { x, y, plot };
}

/**
 * Mount an interactive chart in `container`. Call update(model) whenever the
 * data, the settings or the theme change. `shape` sets the height as a share
 * of the width, between a least and a most, for charts that sit in a stack.
 * `onReadout` hears which point the reader is on (null for none), and
 * readout(index) shows a point from outside, so that two charts of the same
 * years can be read together.
 */
export function createChart(container, { label, shape = {}, onReadout = () => {} }) {
  const { ratio = 0.5, least = 250, most = 400 } = shape;
  const svg = svgElement('svg', { tabindex: 0, role: 'group' }, null);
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
  let scales = null;
  let hoverLayer = null;
  let activeIndex = null;
  let size = { width: 0, height: 0 };

  function measure() {
    const width = Math.max(280, Math.round(container.clientWidth));
    const height = Math.round(Math.min(most, Math.max(least, width * ratio)));
    return { width, height };
  }

  function render() {
    if (!model) return;
    size = measure();
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    const noun = model.pointNoun || 'year';
    svg.setAttribute('aria-label', `${model.label || label} Use the left and right arrow keys to read values ${noun} by ${noun}.`);
    scales = drawChart(svg, model, size, theme);
    hoverLayer = svgElement('g', { 'pointer-events': 'none' }, svg);
    if (activeIndex !== null && activeIndex < model.xs.length) showYear(activeIndex, false);
    else hideReadout();
  }

  function hideReadout() {
    activeIndex = null;
    tooltip.hidden = true;
    if (hoverLayer) hoverLayer.replaceChildren();
  }

  function showYear(index, announce) {
    activeIndex = index;
    const year = model.labels[index];
    const xPosition = scales.x(model.xs[index]);
    const format = model.format || degrees;
    hoverLayer.replaceChildren();
    svgElement('line', {
      x1: xPosition, x2: xPosition, y1: scales.plot.top, y2: scales.plot.bottom,
      stroke: theme.secondary, 'stroke-width': 1,
    }, hoverLayer);

    const title = document.createElement('div');
    title.className = 'tooltip-title';
    title.textContent = model.readoutNote ? `${year}, ${model.readoutNote}` : String(year);
    tooltip.replaceChildren(title);

    const spoken = [];
    for (const row of model.rows) {
      const value = row.values[index];
      if (isNumber(value) && row.mark !== false) {
        svgElement('circle', {
          cx: xPosition, cy: scales.y(value), r: 4,
          fill: row.color, stroke: theme.surface, 'stroke-width': 2,
        }, hoverLayer);
      }
      const line = document.createElement('div');
      line.className = 'tooltip-row';
      const key = document.createElement('span');
      key.className = 'tooltip-key';
      key.style.setProperty('--key', row.color);
      const number = document.createElement('span');
      number.className = 'tooltip-value';
      number.textContent = isNumber(value) ? (row.format || format)(value) : 'no data';
      const name = document.createElement('span');
      name.className = 'tooltip-name';
      name.textContent = row.name;
      line.append(key, number, name);
      tooltip.appendChild(line);
      spoken.push(`${row.name} ${number.textContent}`);
    }

    tooltip.hidden = false;
    const scale = container.clientWidth / size.width;
    const anchor = xPosition * scale;
    const boxWidth = tooltip.offsetWidth;
    const roomRight = anchor + 14 + boxWidth <= container.clientWidth;
    const roomLeft = anchor - 14 - boxWidth >= 0;
    let left;
    let top = scales.plot.top * scale + 4;
    if (roomRight) left = anchor + 14;
    else if (roomLeft) left = anchor - 14 - boxWidth;
    else {
      // Too narrow to sit beside the crosshair: float above the plot instead of over the lines.
      left = Math.min(container.clientWidth - boxWidth, Math.max(0, anchor - boxWidth / 2));
      top = -tooltip.offsetHeight - 4;
    }
    tooltip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;

    if (announce) announcer.textContent = `${year}: ${spoken.join('; ')}`;
  }

  function indexFromPointer(event) {
    const bounds = svg.getBoundingClientRect();
    const xInChart = ((event.clientX - bounds.left) / bounds.width) * size.width;
    const { plot } = scales;
    const [first, last] = model.domain;
    const xValue = first + ((xInChart - plot.left) / (plot.right - plot.left)) * (last - first);
    const step = model.xs.length > 1 ? model.xs[1] - model.xs[0] : 1;
    const index = Math.round((xValue - model.xs[0]) / step);
    return Math.min(model.xs.length - 1, Math.max(0, index));
  }

  const point = (index, announce) => {
    showYear(index, announce);
    onReadout(index);
  };
  const leave = () => {
    hideReadout();
    onReadout(null);
  };

  svg.addEventListener('pointermove', (event) => {
    if (model && model.rows.length) point(indexFromPointer(event), false);
  });
  svg.addEventListener('pointerdown', (event) => {
    if (model && model.rows.length) point(indexFromPointer(event), false);
  });
  svg.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') leave();
  });
  svg.addEventListener('blur', leave);
  svg.addEventListener('keydown', (event) => {
    if (!model || !model.rows.length) return;
    const last = model.xs.length - 1;
    let next = null;
    if (event.key === 'ArrowRight') next = activeIndex === null ? last : Math.min(last, activeIndex + 1);
    else if (event.key === 'ArrowLeft') next = activeIndex === null ? last : Math.max(0, activeIndex - 1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') leave();
    if (next === null) return;
    event.preventDefault();
    point(next, true);
  });

  new ResizeObserver(() => {
    if (model && measure().width !== size.width) render();
  }).observe(container);

  return {
    update(nextModel, nextTheme) {
      model = nextModel;
      theme = nextTheme;
      render();
    },
    readout(index) {
      if (!model || !scales) return;
      if (index === null || index >= model.xs.length || !model.rows.length) hideReadout();
      else showYear(index, false);
    },
  };
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The chart image could not be drawn.'));
    image.src = url;
  });
}

let fontDataUrl;
async function embeddedFontRule() {
  // An SVG drawn as an image can't fetch the page's font, so inline it.
  if (fontDataUrl === undefined) {
    try {
      const response = await fetch('fonts/archivo-latin.woff2');
      if (!response.ok) throw new Error(String(response.status));
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      fontDataUrl = `data:font/woff2;base64,${btoa(binary)}`;
    } catch (error) {
      fontDataUrl = null;
    }
  }
  if (!fontDataUrl) return '';
  return `@font-face{font-family:Archivo;src:url(${fontDataUrl}) format("woff2");font-weight:100 900;font-stretch:62% 125%;}`;
}

/**
 * Render a self-contained picture of a chart (title, legend, plot and source
 * line) and return it as a PNG blob.
 */
export async function chartToPng({ title, subtitle, legend, model, footnotes }, theme) {
  const width = 1200;
  const padding = 40;
  const plotSize = { width: width - padding * 2, height: 470, scale: 1.3 };
  const plotTop = 132;
  const height = plotTop + plotSize.height + 36 + footnotes.length * 22;

  const svg = svgElement('svg', { xmlns: SVG_NS, width, height, viewBox: `0 0 ${width} ${height}` });
  const style = svgElement('style', {}, svg);
  style.textContent = await embeddedFontRule();
  svgElement('rect', { width, height, fill: theme.surface }, svg);

  const heading = svgElement('text', {
    x: padding, y: 58, fill: theme.ink, 'font-family': FONT, 'font-size': 30, 'font-weight': 700, 'font-stretch': '88%',
  }, svg);
  heading.textContent = title;
  const sub = svgElement('text', { x: padding, y: 86, fill: theme.secondary, 'font-family': FONT, 'font-size': 17 }, svg);
  sub.textContent = subtitle;

  // Legend keys are short strokes, like the lines they name.
  const ruler = document.createElement('canvas').getContext('2d');
  await document.fonts.ready;
  ruler.font = `16px ${FONT}`;
  let cursor = padding;
  for (const item of legend) {
    svgElement('line', { x1: cursor, x2: cursor + 22, y1: 113, y2: 113, stroke: item.color, 'stroke-width': 3, 'stroke-linecap': 'round' }, svg);
    const name = svgElement('text', { x: cursor + 30, y: 118, fill: theme.ink, 'font-family': FONT, 'font-size': 16 }, svg);
    name.textContent = item.name;
    cursor += 30 + ruler.measureText(item.name).width + 28;
  }

  const plot = svgElement('g', { transform: `translate(${padding}, ${plotTop})` }, svg);
  drawChart(plot, model, plotSize, theme);

  footnotes.forEach((line, i) => {
    const y = plotTop + plotSize.height + 38 + i * 22;
    const note = svgElement('text', { x: padding, y, fill: theme.secondary, 'font-family': FONT, 'font-size': 14 }, svg);
    note.textContent = line;
  });

  const source = new XMLSerializer().serializeToString(svg);
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
  try {
    const image = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The chart image could not be saved.'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
