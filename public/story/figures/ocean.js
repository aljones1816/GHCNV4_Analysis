// Chapter 7. Where the sea was measured, what a fleet that changes its
// instruments does to a record (an illustration with invented numbers), and
// the real sea-surface record with and without its corrections.

import { svgElement } from '../../chart.js';
import { coveragePercent, parseRow, regionParts } from '../../gridmath.js';
import { changeAlong, isNumber, linearTrend, periodMeans } from '../../stats.js';
import {
  FLEET_BIASES, correctedFleet, inventedOcean, measuredByFleet,
} from '../invented.js';
import { axes, createPlot } from '../plot.js';
import { equalEarth } from '../projection.js';
import {
  chartFigure, fill, keyName, plain, plainChart, readPalette, showKeys, signed, yearsFrom,
} from '../stepper.js';
import { createMap, landRings } from '../worldmap.js';

const PLAY_MS = 140;
const PREFERRED_YEAR = 1925;
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** Which ocean boxes and which land boxes had a value, year by year. */
export async function oceanCoverage(figure, { load }) {
  const [ocean, landGrid, land] = await Promise.all([load('grid-ocean'), load('grid'), load('land')]);
  const rings = landRings(land);
  const map = createMap(figure.querySelector('.stage'), equalEarth(), { label: figure.dataset.label });
  const slider = figure.querySelector('#ocean-year');
  const output = figure.querySelector('#ocean-year-value');
  const play = figure.querySelector('#ocean-play');
  const lastYear = ocean.first_year + ocean.years - 1;
  slider.min = ocean.first_year;
  slider.max = lastYear;
  slider.value = Math.min(lastYear, Math.max(ocean.first_year, PREFERRED_YEAR));

  const grids = [
    { grid: ocean, series: 'adjusted', colour: (theme) => theme.series.raw },
    { grid: landGrid, series: 'adjusted', colour: (theme) => theme.sequence[2] },
  ].map((each) => ({ ...each, parts: regionParts(each.grid.lat, each.grid.weight), rows: new Map() }));
  const rowOf = (each, year) => {
    if (!each.rows.has(year)) each.rows.set(year, parseRow(each.grid[each.series][year - each.grid.first_year]));
    return each.rows.get(year);
  };

  const draw = () => {
    const theme = readPalette();
    const year = Number(slider.value);
    output.textContent = year;
    map.show(({ ctx, land: drawLand, frame, box, clipToLand }) => {
      drawLand(rings, { fill: theme.map.land });
      grids.forEach((each, layer) => {
        const row = rowOf(each, year);
        const half = each.grid.box_size / 2;
        ctx.save();
        // Land boxes are drawn only where they are land, so that a coastal box does not hide the sea beside it.
        if (layer === 1) clipToLand(rings);
        ctx.fillStyle = each.colour(theme);
        for (let i = 0; i < row.length; i++) {
          if (!isNumber(row[i]) || !(each.grid.weight[i] > 0)) continue;
          box(each.grid.lat[i] - half, each.grid.lon[i] - half, each.grid.box_size);
          ctx.fill();
          ctx.strokeStyle = theme.page;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
        ctx.restore();
      });
      drawLand(rings, { stroke: theme.map.coast, lineWidth: 0.6 });
      frame(theme.axis);
    });
    const [sea, ground] = grids.map((each) => `${Math.round(coveragePercent(rowOf(each, year), each.parts))}%`);
    fill(figure, { year, 'ocean-share': sea, 'land-share': ground });
  };

  let timer = null;
  const stop = () => {
    clearInterval(timer);
    timer = null;
    play.setAttribute('aria-pressed', 'false');
  };
  play.addEventListener('click', () => {
    if (timer) {
      stop();
      return;
    }
    play.setAttribute('aria-pressed', 'true');
    slider.value = slider.min;
    draw();
    timer = setInterval(() => {
      if (Number(slider.value) >= lastYear) {
        stop();
        return;
      }
      slider.value = Number(slider.value) + 1;
      draw();
    }, PLAY_MS);
  });
  slider.addEventListener('input', () => {
    if (timer) stop();
    draw();
  });
  draw();
  return { redraw: draw };
}

/** An invented ocean with a known warming, measured by buckets, then engine intakes, then buoys. */
export function fleet(figure) {
  const own = figure.querySelector('[data-role="own"]');
  const sliders = { bucket: figure.querySelector('#bias-bucket'), intake: figure.querySelector('#bias-intake') };
  const outputs = { bucket: figure.querySelector('#bias-bucket-value'), intake: figure.querySelector('#bias-intake-value') };
  const ocean = inventedOcean();
  const { years, truth, shares, recent } = ocean;
  const first = years[0];
  const last = years[years.length - 1];
  const since = recent - first;
  const measured = measuredByFleet(ocean);
  const upTo = (values, year) => values.map((value, i) => (years[i] <= year ? value : null));
  const rise = (values, from = 0) => changeAlong(linearTrend(years.slice(from), values.slice(from)));
  // Wide enough for anything the reader's own biases can do, so the axis holds still while they drag.
  const extremes = [
    truth,
    measuredByFleet(ocean, { bucket: -Number(sliders.bucket.max), intake: 0, buoy: 0 }),
    measuredByFleet(ocean, { bucket: 0, intake: Number(sliders.intake.max), buoy: 0 }),
    correctedFleet(ocean, measuredByFleet(ocean, { bucket: 0, intake: 0, buoy: 0 })),
    correctedFleet(ocean, measuredByFleet(ocean, { bucket: -Number(sliders.bucket.max), intake: Number(sliders.intake.max), buoy: 0 })),
  ].flat();
  const range = [Math.min(...extremes) - 0.05, Math.max(...extremes) + 0.05];

  // The reader's version of how the instruments really behaved. The correction goes on assuming FLEET_BIASES.
  const real = () => ({ bucket: -Number(sliders.bucket.value), intake: Number(sliders.intake.value), buoy: 0 });

  const values = {
    'true-slope': plain(ocean.perDecade, 2),
    'true-rise': signed(rise(truth)),
    first,
    last,
    'bucket-bias': plain(Math.abs(FLEET_BIASES.bucket), 1),
    'intake-bias': plain(FLEET_BIASES.intake, 1),
    'war-jump': plain((measured[1942 - first] - truth[1942 - first]) - (measured[1938 - first] - truth[1938 - first]), 1),
    'measured-rise': signed(rise(measured)),
    recent,
    'measured-recent': signed(rise(measured, since)),
    'true-recent': signed(rise(truth, since)),
  };

  const build = (theme) => {
    const base = { xs: years, labels: years.map(String), domain: [first, last], range };
    const name = (key) => keyName(figure, key);
    const truthLine = { id: 'truth', color: theme.secondary, kind: 'annual', values: truth, thin: true };
    const truthRow = { id: 'truth', name: name('truth'), color: theme.secondary, values: truth };
    const withMeasured = (mine, more = {}) => ({
      ...base,
      keys: ['truth', 'measured'],
      layers: [{ id: 'measured', color: theme.series.raw, kind: 'annual', values: mine }, truthLine],
      rows: [truthRow, { id: 'measured', name: name('measured'), color: theme.series.raw, values: mine }],
      ...more,
    });
    const mine = measuredByFleet(ocean, real());
    const fixed = correctedFleet(ocean, mine);
    return {
      values,
      how: [null, 'fade', 'fade', 'fade', 'fade'],
      models: [
        { ...base, keys: ['truth'], layers: [truthLine], rows: [truthRow], label: 'The true temperature of an invented ocean, rising steadily.' },
        withMeasured(upTo(measured, 1938), { label: 'Measurements up to 1938 run below the true line by a steady amount.' }),
        withMeasured(upTo(measured, recent - 1), { label: 'Around 1940 the measurements jump from below the true line to above it.' }),
        withMeasured(measured, { label: 'After 1980 the measurements drift back down towards the true line.' }),
        {
          ...base,
          keys: ['truth', 'measured', 'corrected'],
          label: 'The corrected measurements against the true line, with the real biases set by the reader.',
          layers: [
            { id: 'measured', color: theme.series.raw, kind: 'annual', values: mine, thin: true },
            { id: 'corrected', color: theme.series.adjusted, kind: 'annual', values: fixed },
            truthLine,
          ],
          rows: [
            truthRow,
            { id: 'measured', name: name('measured'), color: theme.series.raw, values: mine },
            { id: 'corrected', name: name('corrected'), color: theme.series.adjusted, values: fixed },
          ],
        },
      ],
    };
  };

  const made = chartFigure(figure, build, { shape: { ratio: 0.46, least: 240, most: 360 } });
  made.after((index) => {
    own.hidden = index !== 4;
    outputs.bucket.textContent = plain(Number(sliders.bucket.value), 2);
    outputs.intake.textContent = plain(Number(sliders.intake.value), 2);
  });
  for (const slider of Object.values(sliders)) slider.addEventListener('input', () => made.steps.redraw());

  // Who was doing the measuring: each method's share of the readings, stacked.
  const sharesPlot = createPlot(figure.querySelector('[data-role="fleet"]'), {
    label: 'Share of readings taken by buckets, engine intakes and buoys in each year.', shape: { ratio: 0.2, least: 110, most: 150 },
  });
  const drawShares = (svg, size) => {
    const theme = readPalette();
    const { x, y } = axes(svg, size, {
      x: { domain: [first, last], format: (tick) => String(tick) },
      y: { domain: [0, 100], ticks: [0, 50, 100], format: (tick) => `${tick}%` },
    }, theme);
    const colours = [theme.sequence[1], theme.sequence[2], theme.sequence[4]];
    const tops = [
      shares.map((share) => share.bucket),
      shares.map((share) => share.bucket + share.intake),
      shares.map(() => 1),
    ];
    tops.forEach((top, layer) => {
      const bottom = layer ? tops[layer - 1] : shares.map(() => 0);
      const upper = top.map((value, i) => `${x(years[i]).toFixed(1)},${y(value * 100).toFixed(1)}`);
      const lower = bottom.map((value, i) => `${x(years[i]).toFixed(1)},${y(value * 100).toFixed(1)}`).reverse();
      svgElement('path', { d: `M${upper.join('L')}L${lower.join('L')}Z`, fill: colours[layer] }, svg);
    });
  };
  sharesPlot.show(drawShares);

  made.steps.redraw();
  return {
    redraw: () => {
      made.steps.redraw();
      sharesPlot.show(drawShares);
    },
  };
}

/** The real global sea-surface record, with and without its bias adjustments. */
export async function seaSurface(figure, { load }) {
  const data = await load('temperature');
  const chart = plainChart(figure, { shape: { ratio: 0.5, least: 250, most: 380 } });
  const years = yearsFrom(data.first_year, data.last_complete_year);
  const annual = (series) => periodMeans(data.monthly.ocean[series], years.length, ALL_MONTHS);
  const raw = annual('raw');
  const adjusted = annual('adjusted');
  const rise = (values) => changeAlong(linearTrend(years, values));
  fill(figure, {
    first: years[0],
    last: years[years.length - 1],
    'raw-rise': plain(rise(raw), 2),
    'adjusted-rise': plain(rise(adjusted), 2),
  });
  const section = figure.closest('section');
  const check = data.validation && data.validation.ocean && data.validation.ocean.all_boxes;
  if (section && check) fill(section, { 'icoads-rms': plain(check.rms, 2) });
  showKeys(figure, ['raw', 'adjusted']);
  const draw = () => {
    const theme = readPalette();
    chart.update({
      xs: years,
      labels: years.map(String),
      domain: [years[0], years[years.length - 1]],
      layers: [
        { id: 'raw', color: theme.series.raw, kind: 'annual', values: raw },
        { id: 'adjusted', color: theme.series.adjusted, kind: 'annual', values: adjusted },
      ],
      rows: [
        { id: 'raw', name: keyName(figure, 'raw'), color: theme.series.raw, values: raw },
        { id: 'adjusted', name: keyName(figure, 'adjusted'), color: theme.series.adjusted, values: adjusted },
      ],
    }, theme);
  };
  draw();
  return { redraw: draw };
}
