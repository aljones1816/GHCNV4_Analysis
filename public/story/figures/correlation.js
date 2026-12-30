// Chapter 6, second and third figures. How alike the anomalies of two
// stations are, first for one station and four others, then for thousands of
// pairs against the distance between them.

import { createChart, svgElement } from '../../chart.js';
import { isNumber } from '../../stats.js';
import { axes, createPlot, pathThrough } from '../plot.js';
import {
  element, fill, readPalette, showKeys, signed, when, whole,
} from '../stepper.js';

const INITIALS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Four small charts: the hub station in grey, another station over it. */
export async function neighbours(figure, { load }) {
  const story = await load('story');
  const data = story.correlation.example;
  const stage = figure.querySelector('.stage');
  stage.querySelector('.plot-message')?.remove();
  const count = data.hub.anomaly.length;
  const xs = Array.from({ length: count }, (_, i) => data.first_year + (i + 0.5) / 12);
  const labels = xs.map((_, i) => `${INITIALS[i % 12]} ${data.first_year + Math.floor(i / 12)}`);
  const everything = data.others.flatMap((other) => other.anomaly).concat(data.hub.anomaly).filter(isNumber);
  const half = Math.ceil(Math.max(...everything.map(Math.abs)));

  const panels = data.others.map((other) => {
    const title = element('p', { className: 'panel-title' }, [
      other.name,
      element('span', { className: 'panel-detail', textContent: ` ${whole(other.km)} km · correlation ${other.correlation.toFixed(2)}` }),
    ]);
    const mount = element('div', { className: 'plot' });
    stage.append(element('div', {}, [title, mount]));
    return { other, chart: createChart(mount, { label: `Monthly anomalies at ${data.hub.name} and ${other.name}.`, shape: { ratio: 0.5, least: 150, most: 210 } }) };
  });

  const draw = () => {
    const theme = readPalette();
    for (const { other, chart } of panels) {
      chart.update({
        xs,
        labels,
        domain: [data.first_year, data.first_year + count / 12],
        range: [-half, half],
        pointNoun: 'month',
        format: (value) => signed(value, 1),
        layers: [
          { id: 'hub', color: theme.context, kind: 'annual', values: data.hub.anomaly, thin: true },
          { id: 'other', color: theme.series.raw, kind: 'annual', values: other.anomaly, thin: true },
        ],
        rows: [
          { id: 'other', name: other.name, color: theme.series.raw, values: other.anomaly },
          { id: 'hub', name: data.hub.name, color: theme.context, values: data.hub.anomaly },
        ],
      }, theme);
    }
  };
  draw();
  return { redraw: draw };
}

/** Correlation against distance, for a sample of pairs and the typical pair in each band of distance. */
export async function correlation(figure, { load }) {
  const story = await load('story');
  const data = story.correlation.by_distance;
  const stage = figure.querySelector('.stage');
  const plot = createPlot(stage, { label: figure.dataset.label, shape: { ratio: 0.56, least: 260, most: 420 } });
  const buttons = [...figure.querySelectorAll('[data-view]')];
  const bins = data.curves.all.length;
  const centre = (bin) => (bin + 0.5) * data.bin_km;
  let view = 'all';

  // What the readouts quote.
  const medians = (name) => data.curves[name].map((bin) => (bin ? bin[1] : null));
  const all = medians('all');
  const crossing = (level) => {
    for (let bin = 1; bin < bins; bin++) {
      if (all[bin] <= level && all[bin - 1] > level) {
        return centre(bin - 1) + ((all[bin - 1] - level) / (all[bin - 1] - all[bin])) * data.bin_km;
      }
    }
    return null;
  };
  const QUOTED_BIN = 3;
  const two = (value) => (isNumber(value) ? value.toFixed(2) : '');
  fill(figure, {
    'near-km': whole(data.bin_km),
    near: two(all[0]),
    'half-km': whole(Math.round(crossing(0.5) / 50) * 50),
    'zero-km': whole(Math.round(crossing(0.05) / 100) * 100),
    'quoted-from': whole(QUOTED_BIN * data.bin_km),
    'quoted-to': whole((QUOTED_BIN + 1) * data.bin_km),
    cold: two(medians('cold')[QUOTED_BIN]),
    warm: two(medians('warm')[QUOTED_BIN]),
    tropics: two(medians('tropics')[QUOTED_BIN]),
    extratropics: two(medians('extratropics')[QUOTED_BIN]),
    'pair-count': whole(data.pairs_per_bin * bins),
  });

  const draw = (svg, size) => {
    const theme = readPalette();
    const { x, y, plot: area } = axes(svg, size, {
      x: { domain: [0, bins * data.bin_km], format: (tick) => whole(tick) },
      y: { domain: [-0.4, 1], ticks: [-0.4, -0.2, 0, 0.2, 0.4, 0.6, 0.8, 1], format: (tick) => tick.toFixed(1).replace('-', '\u2212') },
    }, theme);
    const curve = (name) => pathThrough(data.curves[name].map((bin, i) => (bin && isNumber(bin[1]) && bin[3] >= 20 ? [x(centre(i)), y(bin[1])] : null)));

    // The sample of pairs, in grey; in the last view the tropical ones are picked out.
    const dots = svgElement('g', { 'fill-opacity': size.width < 520 ? 0.45 : 0.55 }, svg);
    const radius = size.width < 520 ? 1.3 : 1.7;
    data.pairs.km.forEach((km, i) => {
      const tropical = view === 'zone' && data.pairs.zone[i] === 't';
      if (view === 'zone' && data.pairs.zone[i] === '-') return;
      svgElement('circle', {
        cx: x(km).toFixed(1), cy: y(Math.max(-0.4, data.pairs.r[i] / 100)).toFixed(1), r: radius, fill: tropical ? theme.places[2] : theme.context,
      }, dots);
    });

    if (view === 'all') {
      // The middle half of the pairs at each distance, then the typical pair.
      const edges = data.curves.all.map((bin, i) => [x(centre(i)), y(bin[2]), y(bin[0])]);
      const band = `M${edges.map(([px, top]) => `${px.toFixed(1)},${top.toFixed(1)}`).join('L')}`
        + `L${edges.reverse().map(([px, , bottom]) => `${px.toFixed(1)},${bottom.toFixed(1)}`).join('L')}Z`;
      svgElement('path', { d: band, fill: theme.sequence[1], 'fill-opacity': 0.5 }, svg);
      svgElement('path', { d: curve('all'), fill: 'none', stroke: theme.mark, 'stroke-width': 2.25, 'stroke-linejoin': 'round' }, svg);
    } else {
      const lines = view === 'season'
        ? [['cold', theme.map.cool[3]], ['warm', theme.map.warm[3]]]
        : [['extratropics', theme.mark], ['tropics', theme.places[2]]];
      svgElement('path', { d: curve('all'), fill: 'none', stroke: theme.axis, 'stroke-width': 1.5 }, svg);
      for (const [name, colour] of lines) {
        svgElement('path', { d: curve(name), fill: 'none', stroke: colour, 'stroke-width': 2.25, 'stroke-linejoin': 'round' }, svg);
      }
    }
    svgElement('line', { x1: area.left, x2: area.right, y1: y(0), y2: y(0), stroke: theme.axis, 'stroke-width': 1 }, svg);
  };

  const show = () => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
    showKeys(figure, view === 'all' ? ['pairs', 'median', 'spread'] : ['pairs', 'overall', ...(view === 'season' ? ['cold', 'warm'] : ['extratropics', 'tropics'])]);
    when(figure, 'view', view);
    plot.show(draw);
  };
  for (const button of buttons) {
    button.addEventListener('click', () => {
      view = button.dataset.view;
      show();
    });
  }
  show();
  return { redraw: show };
}
