// A bare SVG plot for the figures chart.js does not cover (its x axis is
// always years): a frame with two axes, redrawn when its width changes.

import { svgElement, formatNumber } from '../chart.js';
import { niceTicks } from '../stats.js';

const FONT = 'Archivo, system-ui, -apple-system, "Segoe UI", sans-serif';

/**
 * Mount a plot in `holder`. `draw(svg, size)` is called at first, on
 * redraw() and when the width changes; it should draw everything.
 * `shape` sets the height as a share of the width, between a least and a most.
 */
export function createPlot(holder, { label = '', shape = {}, interactive = false } = {}) {
  const { ratio = 0.5, least = 220, most = 400 } = shape;
  holder.querySelector('.plot-message')?.remove();
  const mount = holder.classList.contains('plot') ? holder : Object.assign(document.createElement('div'), { className: 'plot' });
  if (mount !== holder) holder.append(mount);
  const svg = svgElement('svg', interactive ? { role: 'group' } : { role: 'img' }, mount);
  if (label) svg.setAttribute('aria-label', label);
  let draw = null;
  let size = { width: 0, height: 0 };

  const render = () => {
    if (!draw) return;
    const width = Math.max(240, Math.round(mount.clientWidth));
    size = { width, height: Math.round(Math.min(most, Math.max(least, width * ratio))) };
    svg.replaceChildren();
    svg.setAttribute('viewBox', `0 0 ${size.width} ${size.height}`);
    draw(svg, size);
  };
  new ResizeObserver(() => {
    if (draw && Math.round(mount.clientWidth) !== size.width) render();
  }).observe(mount);

  return {
    svg,
    mount,
    show(painter) {
      draw = painter;
      render();
    },
    redraw: render,
  };
}

export const textStyle = (theme, more = {}) => ({ 'font-family': FONT, 'font-size': 12, fill: theme.secondary, ...more });

/**
 * Draw two axes and their gridlines. Each axis is { domain: [low, high],
 * ticks (optional list), format (optional), title (optional), grid (false to
 * leave the lines out) }. Returns { x, y, plot }: the two scales and the
 * rectangle the data goes in.
 */
export function axes(svg, { width, height }, { x, y, margin = {} }, theme) {
  const room = { top: 10, right: 14, bottom: x.title ? 42 : 26, left: y.title ? 58 : 46, ...margin };
  const plot = { left: room.left, right: width - room.right, top: room.top, bottom: height - room.bottom };
  const yTicks = y.ticks ? { ticks: y.ticks, decimals: y.decimals ?? 0 } : niceTicks(y.domain[0], y.domain[1], y.target ?? 5);
  const yLow = y.ticks ? y.domain[0] : yTicks.ticks[0];
  const yHigh = y.ticks ? y.domain[1] : yTicks.ticks[yTicks.ticks.length - 1];
  const xScale = (value) => plot.left + ((value - x.domain[0]) / (x.domain[1] - x.domain[0])) * (plot.right - plot.left);
  const yScale = (value) => plot.bottom - ((value - yLow) / (yHigh - yLow)) * (plot.bottom - plot.top);
  const text = textStyle(theme);

  for (const tick of yTicks.ticks) {
    const isZero = Math.abs(tick) < 1e-9;
    if (y.grid !== false) {
      svgElement('line', {
        x1: plot.left, x2: plot.right, y1: yScale(tick), y2: yScale(tick), stroke: isZero && y.zero !== false ? theme.axis : theme.grid, 'stroke-width': 1,
      }, svg);
    }
    const label = svgElement('text', { ...text, x: plot.left - 8, y: yScale(tick), 'text-anchor': 'end', 'dominant-baseline': 'central' }, svg);
    label.textContent = y.format ? y.format(tick) : formatNumber(tick, yTicks.decimals);
  }
  svgElement('line', { x1: plot.left, x2: plot.right, y1: plot.bottom, y2: plot.bottom, stroke: theme.axis, 'stroke-width': 1 }, svg);

  const xTicks = x.ticks || niceTicks(x.domain[0], x.domain[1], Math.max(2, Math.floor((plot.right - plot.left) / 80))).ticks
    .filter((tick) => tick >= x.domain[0] - 1e-9 && tick <= x.domain[1] + 1e-9);
  for (const tick of xTicks) {
    const at = typeof tick === 'object' ? tick.at : tick;
    const words = typeof tick === 'object' ? tick.text : (x.format ? x.format(tick) : formatNumber(tick, 0));
    if (typeof tick !== 'object' || tick.mark !== false) {
      svgElement('line', { x1: xScale(at), x2: xScale(at), y1: plot.bottom, y2: plot.bottom + 4, stroke: theme.axis, 'stroke-width': 1 }, svg);
    }
    const anchor = xScale(at) > plot.right - 12 ? 'end' : xScale(at) < plot.left + 12 ? 'start' : 'middle';
    const label = svgElement('text', { ...text, x: xScale(at), y: plot.bottom + 17, 'text-anchor': anchor }, svg);
    label.textContent = words;
  }
  if (x.title) {
    const title = svgElement('text', { ...text, x: (plot.left + plot.right) / 2, y: height - 6, 'text-anchor': 'middle' }, svg);
    title.textContent = x.title;
  }
  if (y.title) {
    const title = svgElement('text', {
      ...text, x: 12, y: (plot.top + plot.bottom) / 2, 'text-anchor': 'middle', transform: `rotate(-90 12 ${(plot.top + plot.bottom) / 2})`,
    }, svg);
    title.textContent = y.title;
  }
  return { x: xScale, y: yScale, plot, yLow, yHigh };
}

/** A polyline through the points that have a value, as a path string. */
export function pathThrough(points) {
  let path = '';
  let down = false;
  for (const point of points) {
    if (!point) {
      down = false;
      continue;
    }
    path += `${down ? 'L' : 'M'}${point[0].toFixed(1)},${point[1].toFixed(1)}`;
    down = true;
  }
  return path;
}
