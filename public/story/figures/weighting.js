// Chapter 5. Why stations are not simply averaged: two regions of equal area,
// grid boxes that are not, and the difference it makes to the land record.

import { svgElement } from '../../chart.js';
import { changeAlong, isNumber, linearTrend } from '../../stats.js';
import { EARTH_RADIUS_KM } from '../estimate.js';
import { createPlot } from '../plot.js';
import { regional } from '../projection.js';
import {
  element, fill, keyName, plain, plainChart, readPalette, showKeys, signed, whole, yearsFrom,
} from '../stepper.js';
import { createMap, landRings } from '../worldmap.js';

// Each little map shows this much around its region, in degrees of latitude
// and in the same number of kilometres east to west, so the two are drawn at
// one scale and the two rectangles can be compared by eye.
const WINDOW_DEGREES = 26;
const PREFERRED_YEAR = 2020;

export async function twoRegions(figure, { load }) {
  const [story, land] = await Promise.all([load('story'), load('land')]);
  const data = story.two_regions;
  const rings = landRings(land);
  const stage = figure.querySelector('.stage');
  stage.querySelector('.plot-message')?.remove();
  const slider = figure.querySelector('#regions-year');
  const output = figure.querySelector('#regions-year-value');
  const lastYear = data.first_year + data.pooled.length - 1;
  slider.min = data.first_year;
  slider.max = lastYear;
  slider.value = Math.min(lastYear, PREFERRED_YEAR);

  const holder = element('div', { className: 'mini-maps' });
  stage.append(holder);
  const rows = ['a', 'b'].map((letter) => figure.querySelector(`[data-id="weighting-fig-regions-row-${letter}"]`));
  const maps = data.regions.map((region, r) => {
    const middle = { lat: (region.south + region.north) / 2, lon: (region.west + region.east) / 2 };
    const halfWidth = WINDOW_DEGREES / 2 / Math.cos((middle.lat * Math.PI) / 180);
    const view = {
      south: middle.lat - WINDOW_DEGREES / 2, north: middle.lat + WINDOW_DEGREES / 2,
      west: middle.lon - halfWidth, east: middle.lon + halfWidth,
    };
    const caption = element('p', { className: 'mini-caption' });
    const cell = element('div', {}, []);
    holder.append(cell);
    const map = createMap(cell, regional(view), { label: `Stations in ${region.name}` });
    cell.append(caption);
    return { region, map, caption, row: rows[r] };
  });

  const draw = () => {
    const theme = readPalette();
    const year = Number(slider.value);
    const index = year - data.first_year;
    output.textContent = year;
    for (const { region, map, caption, row } of maps) {
      // The caption is the name the table uses, so there is one place to change it.
      caption.textContent = row ? row.textContent.trim() : region.name;
      map.show(({ ctx, place, land: drawLand, frame, clip }) => {
        ctx.save();
        clip();
        drawLand(rings, { fill: theme.map.land, stroke: theme.map.coast });
        const [x0, y0] = place(region.west, region.north);
        const [x1, y1] = place(region.east, region.south);
        ctx.fillStyle = theme.wash;
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.strokeStyle = theme.ink;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.fillStyle = theme.series.raw;
        region.places.years.forEach((reported, i) => {
          if (reported[index] !== '1') return;
          const [x, y] = place(region.places.lon[i] / 100, region.places.lat[i] / 100);
          ctx.beginPath();
          ctx.arc(x, y, 2.4, 0, 2 * Math.PI);
          ctx.fill();
        });
        ctx.restore();
        frame(theme.axis);
      });
    }
    const [a, b] = data.regions;
    fill(figure, {
      year,
      area: `${a.area_million_km2.toFixed(2)} million km²`,
      'count-a': whole(a.stations[index]),
      'anomaly-a': isNumber(a.anomaly[index]) ? signed(a.anomaly[index], 2) : 'no data',
      'count-b': whole(b.stations[index]),
      'anomaly-b': isNumber(b.anomaly[index]) ? signed(b.anomaly[index], 2) : 'no data',
      'count-all': whole(a.stations[index] + b.stations[index]),
      pooled: isNumber(data.pooled[index]) ? signed(data.pooled[index], 2) : 'no data',
      'by-region': isNumber(data.by_region[index]) ? signed(data.by_region[index], 2) : 'no data',
    });
  };
  slider.addEventListener('input', draw);
  draw();
  return { redraw: draw };
}

/** Every 5° box on the globe at its true width: the rows shrink towards the poles. */
export function gridArea(figure) {
  const SIZE = 5;
  const circumference = 2 * Math.PI * EARTH_RADIUS_KM;
  const widthAt = (lat) => (circumference / (360 / SIZE)) * Math.cos((lat * Math.PI) / 180);
  const bandArea = (south) => Math.sin(((south + SIZE) * Math.PI) / 180) - Math.sin((south * Math.PI) / 180);
  const NORTH = 60;
  fill(figure, {
    'equator-width': `${whole(widthAt(0))} km`,
    'north-width': `${whole(widthAt(NORTH + SIZE / 2))} km`,
    'north-share': `${Math.round((100 * bandArea(NORTH)) / bandArea(0))}%`,
  });

  const plot = createPlot(figure.querySelector('.stage'), { label: figure.dataset.label, shape: { ratio: 0.5, least: 150, most: 260 } });
  const draw = (svg, { width, height }) => {
    const theme = readPalette();
    const scale = Math.min((width - 2) / 360, (height - 2) / 180);
    const cx = width / 2;
    const y = (lat) => height / 2 - lat * scale;
    let outline = '';
    const box = (south, column) => {
      const squeeze = Math.cos(((south + SIZE / 2) * Math.PI) / 180);
      const left = cx + (-180 + column * SIZE) * squeeze * scale;
      return { x: left, y: y(south + SIZE), width: SIZE * squeeze * scale, height: SIZE * scale };
    };
    for (let south = -90; south < 90; south += SIZE) {
      for (let column = 0; column < 360 / SIZE; column++) {
        const b = box(south, column);
        outline += `M${b.x.toFixed(1)},${b.y.toFixed(1)}h${b.width.toFixed(2)}v${b.height.toFixed(1)}h${(-b.width).toFixed(2)}Z`;
      }
    }
    svgElement('path', { d: outline, fill: theme.map.land, stroke: theme.axis, 'stroke-width': 0.5 }, svg);
    // One box at the equator and one at 60°N, in the same column.
    const column = 360 / SIZE / 2 + 2;
    svgElement('rect', { ...box(0, column), fill: theme.series.adjusted }, svg);
    svgElement('rect', { ...box(NORTH, column), fill: theme.series.raw }, svg);
  };
  plot.show(draw);
  return { redraw: () => plot.show(draw) };
}

/** The land record from the plain mean of stations and from the area-weighted grid. */
export async function weighting(figure, { load }) {
  const lab = await load('lab');
  const chart = plainChart(figure, { shape: { ratio: 0.5, least: 250, most: 380 } });
  const years = yearsFrom(lab.first_year, lab.first_year + lab.years - 1);
  const { stations, hemispheres } = lab.weighting;
  const rise = (values) => changeAlong(linearTrend(years, values));
  fill(figure, {
    first: years[0],
    last: years[years.length - 1],
    'plain-rise': plain(rise(stations), 2),
    'grid-rise': plain(rise(hemispheres), 2),
  });
  showKeys(figure, ['stations', 'hemispheres']);
  const draw = () => {
    const theme = readPalette();
    chart.update({
      xs: years,
      labels: years.map(String),
      domain: [years[0], years[years.length - 1]],
      layers: [
        { id: 'stations', color: theme.secondary, kind: 'annual', values: stations, thin: true },
        { id: 'hemispheres', color: theme.series.raw, kind: 'annual', values: hemispheres },
      ],
      rows: [
        { id: 'hemispheres', name: keyName(figure, 'hemispheres'), color: theme.series.raw, values: hemispheres },
        { id: 'stations', name: keyName(figure, 'stations'), color: theme.secondary, values: stations },
      ],
    }, theme);
  };
  draw();
  return { redraw: draw };
}
