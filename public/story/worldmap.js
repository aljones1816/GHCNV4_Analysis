// A map drawn on a canvas: land, and whatever a figure puts on top of it.
// Canvas because the busiest of these maps has 20,000 dots.

import { fit, parseOutline } from './projection.js';

const outlines = new WeakMap();

/** The rings of a land outline file, parsed once. */
export function landRings(land) {
  if (!outlines.has(land)) outlines.set(land, parseOutline(land.path));
  return outlines.get(land);
}

/**
 * Mount a map in `holder`. `paint(tools)` is called whenever the map has to
 * be drawn again: at first, when its width changes, and on redraw(). Tools:
 *   ctx            the canvas context, scaled so that one unit is one CSS pixel
 *   width, height  the size of the picture in CSS pixels
 *   place(lon, lat)   where a point goes, as [x, y]
 *   land(rings, { fill, stroke })   draw the land
 *   frame(colour)  outline the map's edge (the whole globe, or the region's rectangle)
 *   box(south, west, size)   trace a grid box as a path, ready to fill or stroke
 *   clip()         keep later drawing inside the map's edge
 *   clipToLand(rings)   keep later drawing inside the land
 */
export function createMap(holder, projection, { label = '', padding = 1, most = Infinity } = {}) {
  holder.querySelector('.plot-message')?.remove();
  const mount = document.createElement('div');
  mount.className = 'plot';
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  if (label) canvas.setAttribute('aria-label', label);
  mount.append(canvas);
  holder.append(mount);

  let paint = null;
  let size = { width: 0, height: 0 };
  let fitted = null;

  const edge = (ctx) => {
    ctx.beginPath();
    if (projection.whole) {
      // The edge of the world: the meridians at 180° east and west.
      for (let lat = -90; lat <= 90; lat += 2) ctx.lineTo(...fitted.place(180, lat));
      for (let lat = 90; lat >= -90; lat -= 2) ctx.lineTo(...fitted.place(-180, lat));
      ctx.closePath();
    } else {
      const { south, north, west, east } = projection.bounds;
      const [x0, y0] = fitted.place(west, north);
      const [x1, y1] = fitted.place(east, south);
      ctx.rect(x0, y0, x1 - x0, y1 - y0);
    }
  };

  function draw() {
    if (!paint) return;
    const width = Math.min(most, Math.max(240, Math.round(mount.clientWidth)));
    fitted = fit(projection, width, padding);
    const height = Math.round(fitted.height);
    size = { width, height };
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.aspectRatio = `${width} / ${height}`;
    canvas.style.maxWidth = `${width}px`;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineJoin = 'round';
    paint({
      ctx,
      width,
      height,
      place: fitted.place,
      land(rings, { fill = null, stroke = null, lineWidth = 0.75 } = {}) {
        ctx.beginPath();
        for (const ring of rings) {
          ring.forEach(([lon, lat], i) => {
            const [x, y] = fitted.place(lon, lat);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.closePath();
        }
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = lineWidth;
          ctx.stroke();
        }
      },
      /** Keep later drawing inside the land, until ctx.restore(). Call ctx.save() first. */
      clipToLand(rings) {
        ctx.beginPath();
        for (const ring of rings) {
          ring.forEach(([lon, lat], i) => {
            const [x, y] = fitted.place(lon, lat);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.closePath();
        }
        ctx.clip();
      },
      frame(colour, lineWidth = 1) {
        edge(ctx);
        ctx.strokeStyle = colour;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      },
      clip() {
        edge(ctx);
        ctx.clip();
      },
      box(south, west, size = 5, inset = 0) {
        const north = south + size;
        const east = west + size;
        const middle = (south + north) / 2;
        // Sides along a meridian bend a little on a world map, so each gets a point half-way.
        const corners = [
          [west, north], [east, north], [east, middle], [east, south], [west, south], [west, middle],
        ].map(([lon, lat]) => fitted.place(lon, lat));
        ctx.beginPath();
        if (inset) {
          const cx = corners.reduce((sum, corner) => sum + corner[0], 0) / corners.length;
          const cy = corners.reduce((sum, corner) => sum + corner[1], 0) / corners.length;
          corners.forEach(([x, y], i) => {
            const px = x + Math.sign(cx - x) * inset;
            const py = y + Math.sign(cy - y) * inset;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
        } else {
          corners.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        }
        ctx.closePath();
      },
    });
  }

  new ResizeObserver(() => {
    if (paint && Math.round(mount.clientWidth) !== size.width) draw();
  }).observe(mount);

  return {
    canvas,
    mount,
    /** Set what the map shows and draw it. */
    show(painter) {
      paint = painter;
      draw();
    },
    redraw: draw,
    /** Where a point is, in CSS pixels from the canvas's top-left corner, as last drawn. */
    place: (lon, lat) => (fitted ? fitted.place(lon, lat) : [0, 0]),
    get size() {
      return size;
    },
  };
}

/** A pattern of thin diagonal lines in `colour`, for values that were estimated and not measured. */
export function hatch(ctx, colour, gap = 4) {
  const tile = document.createElement('canvas');
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  tile.width = gap * ratio;
  tile.height = gap * ratio;
  const pen = tile.getContext('2d');
  pen.scale(ratio, ratio);
  pen.strokeStyle = colour;
  pen.lineWidth = 1;
  pen.beginPath();
  pen.moveTo(-1, gap + 1);
  pen.lineTo(gap + 1, -1);
  pen.moveTo(-1, 1);
  pen.lineTo(1, -1);
  pen.moveTo(gap - 1, gap + 1);
  pen.lineTo(gap + 1, gap - 1);
  pen.stroke();
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern.setTransform) pattern.setTransform(new DOMMatrix().scale(1 / ratio));
  return pattern;
}

/** A row of swatches with the values at their edges, written into a .scale element. */
export function drawScale(holder, colours, labels, unit = '') {
  const steps = document.createElement('span');
  steps.className = 'scale-steps';
  for (const colour of colours) {
    const step = document.createElement('span');
    step.style.background = colour;
    steps.append(step);
  }
  const low = document.createElement('span');
  low.textContent = labels[0];
  const high = document.createElement('span');
  high.textContent = `${labels[1]}${unit}`;
  holder.replaceChildren(low, steps, high);
}
