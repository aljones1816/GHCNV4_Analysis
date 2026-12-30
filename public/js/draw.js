// Canvas drawing shared by every figure: the Simple World map, Earth maps, line plots and scatter plots.
// The look follows the design kit's reference (reference/story.js); colours come from assets/tokens.css.

let palette = null;

/** The design tokens, read once from the stylesheet, plus the few map tints the reference adds. */
export function colours() {
  if (palette) return palette;
  const style = getComputedStyle(document.documentElement);
  const token = (name, fallback) => style.getPropertyValue(name).trim() || fallback;
  palette = {
    paper: token('--paper-white', '#fffcf5'),
    page: token('--paper', '#f7f4eb'),
    earthPaper: token('--earth-paper', '#f0f3ee'),
    ink: token('--ink', '#233833'),
    muted: token('--muted', '#59716a'),
    rule: token('--rule', '#c9d0c4'),
    ocean: token('--ocean', '#cfe0df'),
    land: token('--land', '#d9d7b2'),
    coast: token('--coast', '#727e5f'),
    station: token('--station', '#264b47'),
    accent: token('--accent', '#a8502d'),
    cold: token('--cold', '#477caa'),
    neutral: token('--neutral', '#f4efe2'),
    warm: token('--warm', '#b4442c'),
    missing: token('--missing', '#dedfd6'),
    truth: token('--line-truth', '#2d5149'),
    recon: token('--line-recon', '#b14d2e'),
    naive: token('--line-naive', '#778682'),
    graticule: '#aec7c5',
    equator: '#87a6a3',
    gridLine: '#70847a',
    cellObserved: 'rgba(91,140,102,.48)',
    cellEmpty: 'rgba(239,238,227,.62)',
    hatchLine: '#9fa99c',
    frame: '#b7c4b8',
    landLabel: '#486259',
    seaLabel: '#587879',
    zero: '#a2a99f',
  };
  return palette;
}

const FONT = 'Plex, Arial, sans-serif';

/**
 * Size a canvas to its box at the device's resolution and return a context scaled to CSS pixels.
 * The height follows the width through the ratio of the canvas's width and height attributes,
 * or data-ratio-narrow below 480 px when a figure needs to be taller on a phone.
 */
export function prepare(canvas) {
  const box = canvas.getBoundingClientRect().width || canvas.parentElement.clientWidth || 600;
  const w = Math.max(200, Math.floor(box));
  if (!canvas.dataset.ratio) canvas.dataset.ratio = canvas.getAttribute('height') / canvas.getAttribute('width');
  // A figure pinned above the text on a phone is drawn shorter, to leave room to read under it.
  const pinned = canvas.dataset.ratioPinned && canvas.closest('[data-mode="pinned"] .scene-stage');
  const ratio = Number(pinned ? canvas.dataset.ratioPinned
    : w < 480 && canvas.dataset.ratioNarrow ? canvas.dataset.ratioNarrow : canvas.dataset.ratio);
  const h = Math.max(pinned ? 96 : 160, Math.round(w * ratio));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.style.height = `${h}px`;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  c.clearRect(0, 0, w, h);
  return { c, w, h };
}

export function stroke(c, colour, width = 1) {
  c.strokeStyle = colour;
  c.lineWidth = width;
}

export function label(c, value, x, y, { size = 12, colour = colours().ink, align = 'left', bold = false,
  baseline = 'middle', halo = null } = {}) {
  c.font = `${bold ? '700 ' : ''}${size}px ${FONT}`;
  c.textAlign = align;
  c.textBaseline = baseline;
  if (halo) {
    c.strokeStyle = halo;
    c.lineWidth = 3;
    c.lineJoin = 'round';
    c.strokeText(value, x, y);
  }
  c.fillStyle = colour;
  c.fillText(value, x, y);
}

function mix(from, to, t) {
  const a = from.match(/\w\w/g).map((pair) => parseInt(pair, 16));
  const b = to.match(/\w\w/g).map((pair) => parseInt(pair, 16));
  return `#${a.map((value, i) => Math.round(value + (b[i] - value) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Colour of an anomaly on the diverging scale, which is symmetric about zero and saturates at ±scale. */
export function diverging(value, scale) {
  const C = colours();
  const share = Math.min(1, Math.abs(value) / scale);
  return mix(C.neutral, value < 0 ? C.cold : C.warm, share);
}

/** Diagonal hatching over a rectangle: the mark for "no estimate here". */
export function hatch(c, x, y, w, h) {
  const C = colours();
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.fillStyle = C.missing;
  c.fillRect(x, y, w, h);
  stroke(c, C.hatchLine, 0.8);
  for (let k = -h; k < w; k += 7) {
    c.beginPath();
    c.moveTo(x + k, y + h);
    c.lineTo(x + k + h, y);
    c.stroke();
  }
  c.restore();
}

function polygonPath(c, polygon, project) {
  c.beginPath();
  polygon.forEach(([lon, lat], index) => {
    const [x, y] = project(lon, lat);
    if (index) c.lineTo(x, y);
    else c.moveTo(x, y);
  });
  c.closePath();
}

/** A land station: a dark dot with a pale edge. Variants are told apart by shape, never by colour alone. */
export function stationMark(c, x, y, kind = 'dot', scale = 1) {
  const C = colours();
  if (kind === 'ring') {           // reports, but has no baseline: hollow
    c.beginPath();
    c.arc(x, y, 4.2 * scale, 0, Math.PI * 2);
    c.fillStyle = C.paper;
    c.fill();
    stroke(c, C.station, 1.6);
    c.stroke();
    return;
  }
  const large = kind === 'selected' || kind === 'hidden';
  c.beginPath();
  c.arc(x, y, (large ? 7 : 4.4) * scale, 0, Math.PI * 2);
  c.fillStyle = kind === 'hidden' ? C.paper : C.station;
  c.fill();
  stroke(c, large || kind === 'used' ? C.accent : C.paper, large || kind === 'used' ? 2 : 1.4);
  c.stroke();
  if (kind === 'hidden') {         // withheld: hollow and crossed
    stroke(c, C.accent, 1.4);
    c.beginPath();
    c.moveTo(x - 4, y - 4);
    c.lineTo(x + 4, y + 4);
    c.moveTo(x - 4, y + 4);
    c.lineTo(x + 4, y - 4);
    c.stroke();
  }
}

/** An ocean site: a diamond for a ship's waypoint, a hollow diamond for a buoy. */
export function oceanMark(c, x, y, platform, size = 4.6) {
  const C = colours();
  c.beginPath();
  c.moveTo(x, y - size);
  c.lineTo(x + size, y);
  c.lineTo(x, y + size);
  c.lineTo(x - size, y);
  c.closePath();
  c.fillStyle = platform === 'buoy' ? C.paper : C.cold;
  c.fill();
  stroke(c, platform === 'buoy' ? C.cold : C.paper, platform === 'buoy' ? 1.6 : 1);
  c.stroke();
}

const WHOLE_WORLD = { lonWest: -180, lonEast: 180, latSouth: -90, latNorth: 90 };

/**
 * Draw Simple World. Everything is given in geographic degrees; `window` picks the part shown.
 *
 * options:
 *   regions      land polygons from the model
 *   window       {lonWest, lonEast, latSouth, latNorth}, the whole world by default
 *   shading      {degrees, shift, occupied(lonWest, latSouth)}: tint each cell by whether it holds a station
 *   gridLines    {degrees, shift}: plain grid lines
 *   cells        {degrees, list: [{lonWest, latSouth, value | null}], scale}: anomaly field, clipped to land
 *   lanes        [{path: [[lon, lat], ...]}]
 *   oceanSites   [{lon, lat, platform}]
 *   stations     [{id, name, lon, lat, kind, labelled, scale, alpha}]: scale sizes the mark, alpha fades it
 *   links        [[fromLon, fromLat, toLon, toLat, weight, progress], ...]: lines from a withheld station to its
 *                neighbours; a weight (0 to 1) thickens the line, progress (0 to 1) draws part of it
 *   pulses       [{lon, lat, t}]: a ring opening around a point, t from 0 to 1
 *   A layer of cells, a grid, a lane or a site may carry `alpha` to fade in.
 *   occupancy    {degrees, occupied(lonWest, latSouth)}: veil the cells of a grid that do not count
 *   regionLabels bool; equatorLabel text or null
 *   veil         {title, detail}: cover the map and say why
 *
 * Returns the projection, and leaves on the canvas a function that names what lies under a point,
 * which the review tool uses to attach a comment to a station or a cell.
 */
export function drawWorld(canvas, options) {
  const C = colours();
  const { c, w, h } = prepare(canvas);
  const view = options.window ?? WHOLE_WORLD;
  const margin = 7;
  const pw = w - 2 * margin;
  const ph = h - 2 * margin;
  const project = (lon, lat) => [
    margin + ((lon - view.lonWest) / (view.lonEast - view.lonWest)) * pw,
    margin + ((view.latNorth - lat) / (view.latNorth - view.latSouth)) * ph,
  ];
  const box = (lonWest, latSouth, dLon, dLat) => {
    const [x0, y0] = project(lonWest, latSouth + dLat);
    const [x1, y1] = project(lonWest + dLon, latSouth);
    return [x0, y0, x1 - x0, y1 - y0];
  };
  const regions = options.regions ?? [];

  c.save();
  c.beginPath();
  c.rect(margin, margin, pw, ph);
  c.clip();
  c.fillStyle = C.ocean;
  c.fillRect(margin, margin, pw, ph);

  for (let lat = -60; lat <= 60; lat += 30) {
    if (lat < view.latSouth || lat > view.latNorth) continue;
    const from = project(view.lonWest, lat);
    const to = project(view.lonEast, lat);
    stroke(c, lat === 0 ? C.equator : C.graticule, lat === 0 ? 1.2 : 0.65);
    c.setLineDash(lat === 0 ? [5, 4] : [2, 5]);
    c.beginPath();
    c.moveTo(...from);
    c.lineTo(...to);
    c.stroke();
  }
  c.setLineDash([]);

  for (const region of regions) {
    polygonPath(c, region.polygon, project);
    c.fillStyle = C.land;
    c.fill();
    stroke(c, C.coast, 1);
    c.stroke();
  }

  if (options.shading) {
    const { degrees, shift = 0, occupied } = options.shading;
    c.globalAlpha = options.shading.alpha ?? 1;
    const firstLon = Math.floor((view.lonWest - shift) / degrees) * degrees + shift;
    const firstLat = Math.floor((view.latSouth + 90) / degrees) * degrees - 90;
    for (let lon = firstLon; lon < view.lonEast; lon += degrees) {
      for (let lat = firstLat; lat < view.latNorth; lat += degrees) {
        const [x, y, dx, dy] = box(lon, lat, degrees, degrees);
        c.fillStyle = occupied(lon, lat) ? C.cellObserved : C.cellEmpty;
        c.fillRect(x, y, dx, dy);
        stroke(c, C.gridLine, 0.8);
        c.strokeRect(x, y, dx, dy);
      }
    }
    c.globalAlpha = 1;
  }

  // One layer or several. A land layer is clipped to the coast, so a cell that is half sea is drawn
  // half; a sea layer is drawn whole and the land is laid back over it.
  for (const layer of [options.cells ?? []].flat()) {
    const { degrees, list, scale, over = 'land' } = layer;
    c.save();
    if (over === 'land') {
      c.beginPath();
      for (const region of regions) {
        region.polygon.forEach(([lon, lat], index) => {
          const [x, y] = project(lon, lat);
          if (index) c.lineTo(x, y);
          else c.moveTo(x, y);
        });
        c.closePath();
      }
      c.clip();
    }
    for (const cell of list) {
      const [x, y, dx, dy] = box(cell.lonWest, cell.latSouth, degrees, degrees);
      c.globalAlpha = (layer.alpha ?? 1) * (cell.alpha ?? 1);
      if (c.globalAlpha <= 0) continue;
      if (cell.value === null || cell.value === undefined) hatch(c, x, y, dx, dy);
      else {
        c.fillStyle = diverging(cell.value, scale);
        c.fillRect(x, y, dx + 0.4, dy + 0.4);
      }
    }
    c.globalAlpha = 1;
    c.restore();
    for (const region of regions) {
      polygonPath(c, region.polygon, project);
      if (over === 'ocean') {
        c.fillStyle = C.land;
        c.fill();
      }
      stroke(c, C.coast, 1);
      c.stroke();
    }
  }

  if (options.gridLines) {
    const { degrees, shift = 0 } = options.gridLines;
    c.globalAlpha = options.gridLines.alpha ?? 1;
    stroke(c, C.gridLine, 0.6);
    for (let lon = -180 + shift; lon <= 180; lon += degrees) {
      c.beginPath();
      c.moveTo(...project(lon, view.latSouth));
      c.lineTo(...project(lon, view.latNorth));
      c.stroke();
    }
    for (let lat = -90; lat <= 90; lat += degrees) {
      c.beginPath();
      c.moveTo(...project(view.lonWest, lat));
      c.lineTo(...project(view.lonEast, lat));
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  // Which cells of a grid count, drawn over whatever colours the land: cells left out are veiled and
  // the cells that count are outlined.
  if (options.occupancy) {
    const { degrees, occupied } = options.occupancy;
    c.globalAlpha = options.occupancy.alpha ?? 1;
    const firstLon = Math.floor(view.lonWest / degrees) * degrees;
    const firstLat = Math.floor((view.latSouth + 90) / degrees) * degrees - 90;
    const kept = [];
    for (let lon = firstLon; lon < view.lonEast; lon += degrees) {
      for (let lat = firstLat; lat < view.latNorth; lat += degrees) {
        const rect = box(lon, lat, degrees, degrees);
        if (occupied(lon, lat)) kept.push(rect);
        else {
          c.fillStyle = 'rgba(247,244,235,.66)';
          c.fillRect(...rect);
        }
        stroke(c, C.gridLine, 0.6);
        c.strokeRect(...rect);
      }
    }
    stroke(c, C.ink, 1.7);
    for (const rect of kept) c.strokeRect(...rect);
    c.globalAlpha = 1;
  }

  if (options.regionLabels && w >= 400) {
    // A landmass's name sits where the reference puts it, unless a station is there: then it moves up or
    // down to clear the marks, and is left out if nowhere nearby is clear.
    const marks = (options.stations ?? []).map((station) => project(station.lon, station.lat));
    c.font = `700 11px ${FONT}`;
    for (const region of regions) {
      if (!region.label) continue;
      const [x, y] = project(...region.label);
      const name = region.name.toUpperCase();
      const half = c.measureText(name).width / 2 + 7;
      const clear = (at) => marks.every(([mx, my]) => Math.abs(mx - x) > half || Math.abs(my - at) > 13);
      const at = [0, -15, 15, -28, 28, -42, 42].map((shift) => y + shift).find(clear);
      if (at !== undefined) label(c, name, x, at, { size: 11, colour: C.landLabel, align: 'center', bold: true });
    }
    if (options.equatorLabel) {
      const [x, y] = project(-3, 0);
      label(c, options.equatorLabel.toUpperCase(), x, y - 8, { size: 11, colour: C.seaLabel, align: 'center' });
    }
  }

  for (const lane of options.lanes ?? []) {
    stroke(c, C.cold, 0.9);
    c.globalAlpha = lane.alpha ?? 1;
    c.setLineDash([3, 4]);
    c.beginPath();
    lane.path.forEach(([lon, lat], index) => {
      const [x, y] = project(lon, lat);
      if (index) c.lineTo(x, y);
      else c.moveTo(x, y);
    });
    c.stroke();
  }
  c.globalAlpha = 1;
  c.setLineDash([]);

  const targets = [];
  const small = w < 420;
  for (const site of options.oceanSites ?? []) {
    const [x, y] = project(site.lon, site.lat);
    c.globalAlpha = site.alpha ?? 1;
    oceanMark(c, x, y, site.platform, small ? 3.6 : 4.6);
    targets.push({ x, y, datum: { oceanSite: site.id } });
  }
  c.globalAlpha = 1;

  for (const [fromLon, fromLat, toLon, toLat, weight = null, progress = 1] of options.links ?? []) {
    if (progress <= 0) continue;
    const [x0, y0] = project(fromLon, fromLat);
    const [x1, y1] = project(toLon, toLat);
    stroke(c, C.accent, weight === null ? 1 : 1 + 9 * weight);
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x1, y1);                      // drawn from the neighbour towards the place being estimated
    c.lineTo(x1 + (x0 - x1) * progress, y1 + (y0 - y1) * progress);
    c.stroke();
    c.lineCap = 'butt';
  }

  for (const station of options.stations ?? []) {
    const [x, y] = project(station.lon, station.lat);
    c.globalAlpha = station.alpha ?? 1;
    stationMark(c, x, y, station.kind, station.scale ?? 1);
    targets.push({ x, y, datum: { station: station.id } });
  }
  c.globalAlpha = 1;

  for (const pulse of options.pulses ?? []) {
    if (pulse.t <= 0 || pulse.t >= 1) continue;
    const [x, y] = project(pulse.lon, pulse.lat);
    c.globalAlpha = 1 - pulse.t;
    stroke(c, C.accent, 2);
    c.beginPath();
    c.arc(x, y, 6 + 24 * pulse.t, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 1;
  }
  // Names go beside their marks, each in the first of four places that is inside the map and clear of
  // every mark and every name already placed.
  const placed = (options.stations ?? []).map((station) => {
    const [x, y] = project(station.lon, station.lat);
    return [x - 6, y - 6, x + 6, y + 6];
  });
  c.font = `700 12px ${FONT}`;
  for (const station of options.stations ?? []) {
    if (!station.labelled || (station.alpha ?? 1) < 0.5) continue;
    const [x, y] = project(station.lon, station.lat);
    const width = c.measureText(station.name).width;
    const places = [
      { at: [x + 9, y - 10], align: 'left' }, { at: [x - 9, y - 10], align: 'right' },
      { at: [x + 9, y + 11], align: 'left' }, { at: [x - 9, y + 11], align: 'right' },
    ].map((place) => {
      const x0 = place.align === 'left' ? place.at[0] : place.at[0] - width;
      return { ...place, box: [x0 - 2, place.at[1] - 8, x0 + width + 2, place.at[1] + 8] };
    });
    const clear = ({ box }) => box[0] >= margin && box[2] <= w - margin && box[1] >= margin && box[3] <= h - margin
      && placed.every((other) => box[2] < other[0] || box[0] > other[2] || box[3] < other[1] || box[1] > other[3]);
    const place = places.find(clear) ?? places[x < w - 96 ? 0 : 1];
    placed.push(place.box);
    label(c, station.name, place.at[0], place.at[1], {
      size: 12, align: place.align, bold: true, halo: 'rgba(255,252,245,.75)',
    });
  }

  if (options.veil) {
    c.fillStyle = 'rgba(247,244,235,.86)';
    c.fillRect(margin, margin, pw, ph);
    label(c, options.veil.title, w / 2, h / 2 - 8, { size: 15, align: 'center', bold: true });
    label(c, options.veil.detail, w / 2, h / 2 + 15, { size: 12, colour: C.muted, align: 'center' });
  }

  c.restore();
  stroke(c, C.frame, 1);
  c.strokeRect(margin, margin, pw, ph);

  canvas.datumAt = (px, py) => {
    let best = null;
    for (const target of targets) {
      const distance = Math.hypot(target.x - px, target.y - py);
      if (distance <= 14 && (!best || distance < best.distance)) best = { distance, datum: target.datum };
    }
    if (best) return best.datum;
    if (px < margin || px > margin + pw || py < margin || py > margin + ph) return null;
    const lon = view.lonWest + ((px - margin) / pw) * (view.lonEast - view.lonWest);
    const lat = view.latNorth - ((py - margin) / ph) * (view.latNorth - view.latSouth);
    return { lon: Math.round(lon * 10) / 10, lat: Math.round(lat * 10) / 10 };
  };
  return { project, w, h };
}

function niceStep(span, target) {
  const rough = span / target;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((step) => step >= rough);
}

const MINUS = '\u2212';
const tickText = (value, decimals) => (value < 0 ? MINUS : '') + Math.abs(value).toFixed(decimals);

/**
 * A line plot of yearly values.
 *
 * series: [{id, name, values, colour, width, dashed, hidden, points, reveal, alpha}], values aligned with `first`;
 *         reveal (0 to 1) draws only the first part of the span, alpha fades the line
 * options:
 *   first, from, to   year of values[0], and the span of years drawn
 *   min, max          value range; found from the visible series when not given
 *   unit              text above the value axis, e.g. "°C"
 *   events            [{year, label, colour}]: dashed vertical markers
 *   background        fill behind the plot
 *   band              {low, high, colour}: a shaded range between two series of values
 *   strip             {values, label}: a band under the years, darker where the share (0 to 1) is larger
 *   range             [{values}]: series that set the value range without being drawn
 */
export function plot(canvas, series, options = {}) {
  const C = colours();
  const { c, w, h } = prepare(canvas);
  const first = options.first ?? 1900;
  const from = options.from ?? first;
  const to = options.to ?? first + Math.max(...series.map((each) => each.values.length)) - 1;
  const left = 46;
  const right = 14;
  const pw = w - left - right;
  // An event's label shares the line above the plot with the unit. Where the two would meet, as on
  // a narrow screen, the unit takes a line of its own.
  c.font = `11px ${FONT}`;
  const unitEnd = options.unit ? 4 + c.measureText(options.unit).width + 8 : 0;
  const crowded = (options.events ?? []).some((event) => {
    const x = left + ((event.year - from) / (to - from)) * pw;
    const width = c.measureText(event.label).width;
    return (x + 8 + event.label.length * 6.2 < w - right ? x + 6 : x - 6 - width) < unitEnd;
  });
  const top = crowded ? 40 : 24;
  const bottom = options.strip ? 60 : 30;
  const ph = h - top - bottom;

  const visible = series.filter((each) => !each.hidden);
  const shown = [...visible, ...(options.range ?? [])].flatMap((each) => each.values.slice(from - first, to - first + 1))
    .filter((value) => value !== null && Number.isFinite(value));
  let low = options.min ?? (shown.length ? Math.min(...shown) : -1);
  let high = options.max ?? (shown.length ? Math.max(...shown) : 1);
  if (low === high) {
    low -= 0.5;
    high += 0.5;
  }
  const step = niceStep(high - low, h < 260 ? 4 : 5);
  if (options.min === undefined) low = Math.floor(low / step) * step;
  if (options.max === undefined) high = Math.ceil(high / step) * step;
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)) + (String(step).includes('.25') ? 1 : 0);

  const X = (year) => left + ((year - from) / (to - from)) * pw;
  const Y = (value) => top + ((high - value) / (high - low)) * ph;

  c.fillStyle = options.background ?? C.paper;
  c.fillRect(0, 0, w, h);

  for (let value = Math.ceil(low / step - 1e-9) * step; value <= high + 1e-9; value += step) {
    const y = Y(value);
    stroke(c, C.rule, 0.8);
    c.beginPath();
    c.moveTo(left, y);
    c.lineTo(w - right, y);
    c.stroke();
    label(c, tickText(value, decimals), left - 7, y, { size: 11, colour: C.muted, align: 'right' });
  }
  if (options.unit) label(c, options.unit, 4, 9, { size: 11, colour: C.muted });
  if (low < 0 && high > 0) {
    stroke(c, C.zero, 1);
    c.beginPath();
    c.moveTo(left, Y(0));
    c.lineTo(w - right, Y(0));
    c.stroke();
  }

  const span = to - from;
  const wanted = w < 440 ? 4 : w < 760 ? 6 : 8;
  const yearStep = [1, 2, 5, 10, 20, 25, 50].find((each) => span / each <= wanted) ?? 50;
  for (let year = Math.ceil(from / yearStep) * yearStep; year <= to; year += yearStep) {
    label(c, String(year), X(year), h - bottom + 18, { size: 11, colour: C.muted, align: 'center' });
  }
  if (options.strip) {
    const width = pw / (to - from);
    for (let year = from; year <= to; year++) {
      const share = options.strip.values[year - first];
      if (share === null || share === undefined) continue;
      c.fillStyle = C.station;
      c.globalAlpha = 0.08 + 0.72 * Math.min(1, share);
      c.fillRect(X(year) - width / 2, h - 15, width + 0.5, 9);
    }
    c.globalAlpha = 1;
    stroke(c, C.rule, 0.8);
    c.strokeRect(left - width / 2, h - 15, pw + width, 9);
    if (options.strip.label) label(c, options.strip.label, left - width / 2, h - 24, { size: 10, colour: C.muted });
  }

  if (options.band) {
    c.fillStyle = options.band.colour;
    c.beginPath();
    let started = false;
    for (let year = from; year <= to; year++) {
      const value = options.band.high[year - first];
      if (value === null || value === undefined) continue;
      if (started) c.lineTo(X(year), Y(value));
      else c.moveTo(X(year), Y(value));
      started = true;
    }
    for (let year = to; year >= from; year--) {
      const value = options.band.low[year - first];
      if (value === null || value === undefined) continue;
      c.lineTo(X(year), Y(value));
    }
    c.closePath();
    c.fill();
  }

  for (const event of options.events ?? []) {
    const x = X(event.year);
    stroke(c, event.colour ?? C.accent, 1);
    c.setLineDash([3, 4]);
    c.beginPath();
    c.moveTo(x, top);
    c.lineTo(x, h - bottom);
    c.stroke();
    c.setLineDash([]);
    const fits = x + 8 + event.label.length * 6.2 < w - right;
    label(c, event.label, fits ? x + 6 : x - 6, top - 10, {
      size: 11, colour: event.colour ?? C.accent, align: fits ? 'left' : 'right',
    });
  }

  c.save();
  c.beginPath();
  c.rect(left, top - 2, pw, ph + 4);
  c.clip();
  for (const each of visible) {
    const reveal = each.reveal ?? 1;
    if (reveal <= 0) continue;
    c.save();
    if (reveal < 1) {
      c.beginPath();
      c.rect(left, top - 2, pw * reveal + 1, ph + 4);
      c.clip();
    }
    c.globalAlpha = each.alpha ?? 1;
    stroke(c, each.colour, each.width ?? 2);
    c.setLineDash(each.dashed ? [5, 4] : []);
    c.lineJoin = 'round';
    c.beginPath();
    let drawing = false;
    for (let year = from; year <= to; year++) {
      const value = each.values[year - first];
      if (value === null || value === undefined) {
        drawing = false;
        continue;
      }
      if (drawing) c.lineTo(X(year), Y(value));
      else c.moveTo(X(year), Y(value));
      drawing = true;
    }
    c.stroke();
    c.setLineDash([]);
    // A value with no neighbour on either side would otherwise be invisible.
    for (let year = from; year <= to; year++) {
      const at = year - first;
      const value = each.values[at];
      if (value === null || value === undefined) continue;
      const alone = (each.values[at - 1] ?? null) === null && (each.values[at + 1] ?? null) === null;
      if (alone || each.points) {
        c.beginPath();
        c.arc(X(year), Y(value), each.points ? 2.2 : 1.8, 0, Math.PI * 2);
        c.fillStyle = each.colour;
        c.fill();
      }
    }
    c.restore();
  }
  c.restore();

  canvas.datumAt = (px) => {
    if (px < left || px > w - right) return null;
    return { year: Math.round(from + ((px - left) / pw) * span) };
  };
  return { X, Y, w, h, left, right, top, bottom };
}

/**
 * Pairs of values on one shared axis, a row for each pair: two marks joined by a line, with the gap
 * between them written out. Used where the same two estimates are compared across several runs.
 *
 * rows: [{label, a, b, note}]; options: min, max, unit, aColour, bColour
 */
export function dumbbell(canvas, rows, options = {}) {
  const C = colours();
  const { c, w, h } = prepare(canvas);
  const narrow = w < 430;
  const left = narrow ? 12 : 198;
  const right = narrow ? 12 : 92;
  const top = 26;
  const bottom = 26;
  const pw = w - left - right;
  const ph = h - top - bottom;
  const values = rows.flatMap((row) => [row.a, row.b]);
  const step = options.step ?? 0.1;
  const low = options.min ?? Math.floor((Math.min(...values) - 1e-9) / step) * step;
  const high = options.max ?? Math.ceil((Math.max(...values) + 1e-9) / step) * step;
  const X = (value) => left + ((value - low) / (high - low)) * pw;

  c.fillStyle = C.paper;
  c.fillRect(0, 0, w, h);
  for (let value = low; value <= high + 1e-9; value += step) {
    stroke(c, Math.abs(value) < 1e-9 ? C.zero : C.rule, 0.8);
    c.beginPath();
    c.moveTo(X(value), top);
    c.lineTo(X(value), h - bottom);
    c.stroke();
    label(c, (value > 0 ? '+' : '') + tickText(value, 1), X(value), h - 12, { size: 11, colour: C.muted, align: 'center' });
  }
  if (options.unit) label(c, options.unit, left, 9, { size: 11, colour: C.muted });
  rows.forEach((row, index) => {
    const y = top + ((index + 0.5) / rows.length) * ph;
    if (narrow) label(c, row.label, left, y - 15, { size: 12, bold: true });
    else label(c, row.label, left - 14, y, { size: 13, align: 'right', bold: true });
    stroke(c, C.ink, 1.4);
    c.beginPath();
    c.moveTo(X(row.a), y);
    c.lineTo(X(row.b), y);
    c.stroke();
    c.beginPath();
    c.arc(X(row.a), y, 6, 0, Math.PI * 2);
    c.fillStyle = options.aColour ?? C.naive;
    c.fill();
    c.beginPath();
    c.rect(X(row.b) - 5.5, y - 5.5, 11, 11);
    c.fillStyle = options.bColour ?? C.recon;
    c.fill();
    if (row.note) {
      if (narrow) label(c, row.note, w - right, y - 15, { size: 12, align: 'right', colour: C.muted });
      else label(c, row.note, w - right + 12, y, { size: 13 });
    }
  });
  canvas.datumAt = () => null;
}

/**
 * A scatter of points with an optional fitted curve and a marked position on the horizontal axis.
 * options: xMax, yMin, yMax, xUnit, yLabel, curve(x) -> y, marker {x, label}
 */
export function scatter(canvas, points, options) {
  const C = colours();
  const { c, w, h } = prepare(canvas);
  const left = 40;
  const right = 12;
  const top = 22;
  const bottom = 32;
  const pw = w - left - right;
  const ph = h - top - bottom;
  const { xMax, yMin, yMax } = options;
  const X = (value) => left + (value / xMax) * pw;
  const Y = (value) => top + ((yMax - value) / (yMax - yMin)) * ph;

  c.fillStyle = C.paper;
  c.fillRect(0, 0, w, h);
  for (let value = yMin; value <= yMax + 1e-9; value += 0.5) {
    stroke(c, value === 0 ? C.zero : C.rule, value === 0 ? 1 : 0.8);
    c.beginPath();
    c.moveTo(left, Y(value));
    c.lineTo(w - right, Y(value));
    c.stroke();
    label(c, tickText(value, 1), left - 7, Y(value), { size: 11, colour: C.muted, align: 'right' });
  }
  const xStep = w < 380 ? 4000 : 2000;
  c.font = `11px ${FONT}`;
  const unitLeft = w - right - c.measureText(options.xUnit).width - 34;
  for (let value = 0; value <= xMax; value += xStep) {
    if (X(value) > unitLeft) break;
    label(c, value.toLocaleString('en-US'), X(value), h - 14, { size: 11, colour: C.muted, align: 'center' });
  }
  label(c, options.yLabel, 4, 9, { size: 11, colour: C.muted });
  label(c, options.xUnit, w - right, h - 14, { size: 11, colour: C.muted, align: 'right' });

  c.fillStyle = 'rgba(38,75,71,.55)';
  for (const [x, y] of points) {
    if (x > xMax) continue;
    c.beginPath();
    c.arc(X(x), Y(Math.max(yMin, Math.min(yMax, y))), 2.4, 0, Math.PI * 2);
    c.fill();
  }
  if (options.curve) {
    stroke(c, C.recon, 2);
    c.beginPath();
    for (let x = 0; x <= xMax; x += xMax / 80) {
      if (x === 0) c.moveTo(X(x), Y(options.curve(x)));
      else c.lineTo(X(x), Y(options.curve(x)));
    }
    c.stroke();
  }
  if (options.marker) {
    const x = X(options.marker.x);
    stroke(c, C.accent, 1);
    c.setLineDash([3, 4]);
    c.beginPath();
    c.moveTo(x, top);
    c.lineTo(x, h - bottom);
    c.stroke();
    c.setLineDash([]);
    label(c, options.marker.label, x + 6, top - 10, { size: 11, colour: C.accent });
  }
  canvas.datumAt = (px) => (px < left || px > w - right ? null
    : { distanceKm: Math.round(((px - left) / pw) * xMax) });
}

/**
 * Earth's coastlines and a set of filled squares, on a plate-carrée map.
 * outline: SVG path in degrees with y = minus latitude (public/data/land.json).
 * squares: [{lon, lat, size, colour}] with lon/lat of the south-west corner; `background` fills the sea.
 */
export function drawEarth(canvas, outline, squares, options = {}) {
  const C = colours();
  const { c, w, h } = prepare(canvas);
  const south = options.latSouth ?? -60;
  const north = options.latNorth ?? 85;
  const sx = w / 360;
  const sy = h / (north - south);
  c.fillStyle = options.background ?? C.ocean;
  c.fillRect(0, 0, w, h);

  c.save();
  c.translate(180 * sx, north * sy);
  c.scale(sx, sy);
  const land = new Path2D(outline);
  c.fillStyle = options.land ?? C.land;
  c.fill(land);
  c.restore();

  for (const square of squares) {
    c.fillStyle = square.colour;
    const x = (square.lon + 180) * sx;
    const y = (north - square.lat - square.size) * sy;
    c.fillRect(x, y, Math.max(square.size * sx, options.minPixels ?? 0), Math.max(square.size * sy, options.minPixels ?? 0));
  }

  c.save();
  c.translate(180 * sx, north * sy);
  c.scale(sx, sy);
  stroke(c, options.coast ?? C.coast, 0.7 / sx);
  c.stroke(land);
  c.restore();
  stroke(c, C.frame, 1);
  c.strokeRect(0.5, 0.5, w - 1, h - 1);

  canvas.datumAt = (px, py) => ({
    lon: Math.round((px / sx - 180) * 10) / 10,
    lat: Math.round((north - py / sy) * 10) / 10,
  });
}

// Figures redraw when the window is resized, when the web fonts arrive, and when copy changes.
const figures = new Set();
let pending = null;

export function register(draw) {
  figures.add(draw);
  return draw;
}

export function unregister(draw) {
  figures.delete(draw);
}

export function redrawAll() {
  for (const draw of figures) {
    try {
      draw();
    } catch (error) {
      console.error(error);
    }
  }
}

window.addEventListener('resize', () => {
  clearTimeout(pending);
  pending = setTimeout(redrawAll, 120);
});
