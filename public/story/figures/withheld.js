// Chapter 6, the experiment. A station is hidden, its anomaly is estimated
// from its neighbours (estimate.js, the same rule the pipeline uses), and the
// estimate is compared with what the station recorded.

import { svgElement } from '../../chart.js';
import { binColor } from '../../map.js';
import { isNumber } from '../../stats.js';
import {
  estimateFromNeighbours, estimateSeries, greatCircleKm, rmse, spread,
} from '../estimate.js';
import { axes, createPlot } from '../plot.js';
import { regional } from '../projection.js';
import { fill, plain, readPalette, signed, whole } from '../stepper.js';
import { createMap, drawScale, landRings } from '../worldmap.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Colour steps for a monthly anomaly at one station, in °C.
const EDGES = [0.5, 1, 2, 3, 5];
// The month the figure opens on, counted from the first month in the file.
const FIRST_MONTH = 108;

export async function withheld(figure, { load }) {
  const [data, land] = await Promise.all([load('withheld'), load('land')]);
  const rings = landRings(land);
  const role = (name) => figure.querySelector(`[data-role="${name}"]`);
  const degrees = (list) => list.map((value) => (isNumber(value) ? value / 100 : null));

  // Each station with its own readings, its neighbours nearest first, and the estimate for every month.
  const stations = data.sample.map((station) => {
    const near = station.neighbours.map((each) => ({ ...each, anomaly: degrees(each.anomaly) })).sort((a, b) => a.km - b.km);
    const actual = degrees(station.anomaly);
    const estimate = estimateSeries(near, data.months, { radiusKm: data.method.radius_km, most: data.method.max_neighbours });
    return { ...station, actual, near, estimate, miss: rmse(estimate, actual), normal: spread(actual) };
  });

  let current = 0;
  let month = FIRST_MONTH;
  let revealed = false;
  const usable = (station, m) => isNumber(station.actual[m]) && isNumber(station.estimate[m]);
  if (!usable(stations[0], month)) month = stations[0].actual.findIndex((_, m) => usable(stations[0], m));

  const scatter = createPlot(role('scatter'), { label: 'Estimate against recorded anomaly, every month.', shape: { ratio: 0.8, least: 230, most: 330 } });
  const sample = createPlot(role('sample'), { label: 'Typical miss for each station in the sample.', shape: { ratio: 0.36, least: 200, most: 280 }, interactive: true });
  const mapHolder = role('map');
  mapHolder.querySelector('.plot-message')?.remove();
  let map = null;
  let mapFor = -1;

  const name = (station) => (station.country ? `${station.name}, ${station.country}` : station.name);
  const monthName = (m) => `${MONTHS[m % 12]} ${data.first_year + Math.floor(m / 12)}`;

  const drawMap = (theme) => {
    const station = stations[current];
    const values = station.near.map((each) => each.anomaly[month]);
    const { used } = estimateFromNeighbours(values, station.near.map((each) => each.km), {
      radiusKm: data.method.radius_km, most: data.method.max_neighbours,
    });
    if (mapFor !== current) {
      // One view per station, wide enough for every neighbour it ever uses.
      const reach = Math.max(120, ...station.near.map((each) => each.km)) * 1.15;
      const tall = Math.min(40, reach / 111.2);
      const wide = Math.min(170, tall / Math.max(0.2, Math.cos((station.lat * Math.PI) / 180)));
      mapHolder.replaceChildren();
      map = createMap(mapHolder, regional({
        south: Math.max(-89, station.lat - tall), north: Math.min(89, station.lat + tall), west: station.lon - wide, east: station.lon + wide,
      }), { label: `${name(station)} and the neighbouring stations used to estimate it.` });
      mapFor = current;
    }
    map.show(({ ctx, place, land: drawLand, frame, clip }) => {
      ctx.save();
      clip();
      // Land is drawn three times so that a view across the 180° meridian is whole.
      for (const turn of [-360, 0, 360]) {
        drawLand(rings.map((ring) => ring.map(([lon, lat]) => [lon + turn, lat])), { fill: theme.map.land, stroke: theme.map.coast });
      }
      const near = (lon) => {
        let value = lon;
        while (value - station.lon > 180) value -= 360;
        while (value - station.lon < -180) value += 360;
        return value;
      };
      const [cx, cy] = place(station.lon, station.lat);
      station.near.forEach((each, i) => {
        const [x, y] = place(near(each.lon), each.lat);
        const takesPart = used.includes(i);
        if (takesPart) {
          ctx.strokeStyle = theme.axis;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
      });
      station.near.forEach((each, i) => {
        const [x, y] = place(near(each.lon), each.lat);
        ctx.beginPath();
        ctx.arc(x, y, used.includes(i) ? 6 : 3.5, 0, 2 * Math.PI);
        if (used.includes(i)) {
          ctx.fillStyle = binColor(values[i], EDGES, theme.map);
          ctx.fill();
          ctx.strokeStyle = theme.ink;
          ctx.lineWidth = 1;
        } else {
          ctx.strokeStyle = theme.context;
          ctx.lineWidth = 1;
        }
        ctx.stroke();
      });
      // The hidden station: a ring until its reading is revealed.
      ctx.beginPath();
      ctx.arc(cx, cy, 8, 0, 2 * Math.PI);
      ctx.fillStyle = revealed ? binColor(station.actual[month], EDGES, theme.map) : theme.page;
      ctx.fill();
      ctx.strokeStyle = theme.estimate;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
      frame(theme.axis);
    });
    drawScale(role('scale'), [...[...theme.map.cool].reverse(), theme.map.middle, ...theme.map.warm],
      [`\u2212${EDGES[EDGES.length - 1]}`, `+${EDGES[EDGES.length - 1]}`], '\u00a0°C');
  };

  const drawScatter = (svg, size) => {
    const theme = readPalette();
    const station = stations[current];
    const present = station.actual.concat(station.estimate).filter(isNumber);
    const half = Math.max(1, Math.ceil(Math.max(...present.map(Math.abs))));
    const format = (tick) => `${tick}`.replace('-', '\u2212');
    const { x, y, plot } = axes(svg, size, {
      x: { domain: [-half, half], format },
      y: { domain: [-half, half], format, target: 5 },
    }, theme);
    // A perfect estimate would put every month on this line.
    svgElement('line', { x1: x(-half), y1: y(-half), x2: x(half), y2: y(half), stroke: theme.secondary, 'stroke-width': 1 }, svg);
    svgElement('line', { x1: x(0), x2: x(0), y1: plot.top, y2: plot.bottom, stroke: theme.axis, 'stroke-width': 1 }, svg);
    const dots = svgElement('g', { fill: theme.context, 'fill-opacity': 0.7 }, svg);
    station.actual.forEach((value, m) => {
      if (!usable(station, m) || m === month) return;
      svgElement('circle', { cx: x(station.estimate[m]).toFixed(1), cy: y(value).toFixed(1), r: 2.2 }, dots);
    });
    if (!usable(station, month)) return;
    if (revealed) {
      svgElement('circle', {
        cx: x(station.estimate[month]), cy: y(station.actual[month]), r: 5.5, fill: theme.estimate, stroke: theme.page, 'stroke-width': 2,
      }, svg);
    } else {
      // Before the reveal only the estimate is known: somewhere on this line.
      svgElement('line', {
        x1: x(station.estimate[month]), x2: x(station.estimate[month]), y1: plot.top, y2: plot.bottom,
        stroke: theme.estimate, 'stroke-width': 2, 'stroke-dasharray': '4 3',
      }, svg);
    }
  };

  const drawSample = (svg, size) => {
    const theme = readPalette();
    const ticks = [10, 30, 100, 300, 1000];
    const log = (km) => Math.log10(Math.max(8, km));
    const highest = Math.max(...stations.map((station) => Math.max(station.miss, station.normal)));
    const { x, y } = axes(svg, size, {
      x: { domain: [log(8), log(1000)], ticks: ticks.map((km) => ({ at: log(km), text: `${whole(km)} km` })) },
      y: { domain: [0, highest * 1.05], target: 4, format: (tick) => `${tick}` },
    }, theme);
    stations.forEach((station, i) => {
      const px = x(log(station.nearest_km));
      svgElement('line', { x1: px, x2: px, y1: y(station.miss), y2: y(station.normal), stroke: theme.axis, 'stroke-width': 1 }, svg);
      svgElement('circle', { cx: px, cy: y(station.normal), r: 4, fill: theme.page, stroke: theme.secondary, 'stroke-width': 1.5 }, svg);
      svgElement('circle', { cx: px, cy: y(station.miss), r: 4.5, fill: theme.estimate, stroke: theme.page, 'stroke-width': 1 }, svg);
      if (i === current) svgElement('circle', { cx: px, cy: y(station.miss), r: 8, fill: 'none', stroke: theme.ink, 'stroke-width': 1.5 }, svg);
      // A wide, invisible target over the pair of dots, so that a fingertip can pick a station.
      const target = svgElement('rect', {
        x: px - 11, y: Math.min(y(station.miss), y(station.normal)) - 11, width: 22, height: Math.abs(y(station.miss) - y(station.normal)) + 22,
        fill: 'transparent', tabindex: 0, role: 'button', style: 'cursor: pointer',
        'aria-label': `${name(station)}: nearest neighbour ${whole(station.nearest_km)} km away, typical miss ${station.miss.toFixed(2)} °C`,
      }, svg);
      const choose = () => {
        current = i;
        pickMonth();
        show();
      };
      target.addEventListener('click', choose);
      target.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        choose();
      });
    });
  };

  function pickMonth() {
    const station = stations[current];
    const months = station.actual.map((_, m) => m).filter((m) => usable(station, m) && m !== month);
    month = months[Math.floor(Math.random() * months.length)];
    revealed = false;
  }

  function show() {
    const theme = readPalette();
    const station = stations[current];
    drawMap(theme);
    scatter.show(drawScatter);
    sample.show(drawSample);
    const estimate = station.estimate[month];
    const actual = station.actual[month];
    for (const part of ['actual', 'miss']) role(part).classList.toggle('is-hidden', !revealed);
    role('reveal').disabled = revealed;
    fill(figure, {
      station: name(station),
      month: monthName(month),
      estimate: signed(estimate, 1).replace('\u00a0°C', ''),
      actual: revealed ? signed(actual, 1).replace('\u00a0°C', '') : '?',
      miss: revealed ? plain(Math.abs(estimate - actual), 1).replace('\u00a0°C', '') : '?',
      months: station.actual.filter((_, m) => usable(station, m)).length,
      'station-miss': plain(station.miss, 2),
      'station-normal': plain(station.normal, 2),
      'nearest-km': `${whole(station.nearest_km)} km`,
      'sample-count': stations.length,
    });
  }

  role('reveal').addEventListener('click', () => {
    revealed = true;
    show();
  });
  role('another-month').addEventListener('click', () => {
    pickMonth();
    show();
  });
  role('another-station').addEventListener('click', () => {
    current = (current + 1) % stations.length;
    pickMonth();
    show();
  });

  const section = figure.closest('section');
  if (section) {
    const every = data.everywhere;
    fill(section, {
      'loo-stations': whole(every.stations),
      'loo-rmse': plain(every.rmse_median, 2),
      'loo-spread': plain(every.spread_median, 2),
      'loo-better': `${(100 * every.better_than_normal).toFixed(1)}%`,
    });
  }

  show();
  return { redraw: show };
}

// Exported for the tests: the distance the page would work out between a station and a neighbour.
export const distanceBetween = (a, b) => greatCircleKm(a.lat, a.lon, b.lat, b.lon);
