// Chapter 3. Where the stations were in each decade, on an equal-area map.

import { equalEarth } from '../projection.js';
import { fill, readPalette, whole } from '../stepper.js';
import { createMap, landRings } from '../worldmap.js';

const PLAY_MS = 750;

export async function network(figure, { load }) {
  const [stations, land] = await Promise.all([load('stations'), load('land')]);
  const map = createMap(figure.querySelector('.stage'), equalEarth(), { label: figure.dataset.label });
  const slider = figure.querySelector('#network-decade');
  const output = figure.querySelector('#network-decade-value');
  const play = figure.querySelector('#network-play');
  const rings = landRings(land);
  const decades = Number(slider.max) + 1;
  const name = (index) => `${stations.first_decade + 10 * index}s`;

  // What the readout quotes, worked out once for every decade.
  const tally = Array.from({ length: decades }, () => ({ count: 0, us: 0, south: 0 }));
  for (let i = 0; i < stations.count; i++) {
    for (let d = 0; d < decades; d++) {
      if (!((stations.decades[i] >> d) & 1)) continue;
      tally[d].count += 1;
      if (stations.conus && stations.conus[i] === '1') tally[d].us += 1;
      if (stations.lat[i] < 0) tally[d].south += 1;
    }
  }
  const share = (part, all) => (all ? `${Math.round((100 * part) / all)}%` : '0%');

  const section = figure.closest('section');
  if (section && stations.median_span_years) {
    fill(section, {
      'median-span': stations.median_span_years,
      century: whole(Math.round(stations.century_or_more / 100) * 100),
    });
  }

  const draw = () => {
    const theme = readPalette();
    const decade = Number(slider.value);
    output.textContent = name(decade);
    map.show(({ ctx, width, place, land: drawLand, frame }) => {
      drawLand(rings, { fill: theme.map.land });
      frame(theme.axis);
      // A dot is small enough that crowded regions fill in and sparse ones can be counted.
      const size = width < 520 ? 1.3 : width < 800 ? 1.7 : 2.1;
      ctx.fillStyle = theme.series.raw;
      ctx.globalAlpha = 0.62;
      for (let i = 0; i < stations.count; i++) {
        if (!((stations.decades[i] >> decade) & 1)) continue;
        const [x, y] = place(stations.lon[i] / 100, stations.lat[i] / 100);
        ctx.fillRect(x - size / 2, y - size / 2, size, size);
      }
      ctx.globalAlpha = 1;
    });
    const now = tally[decade];
    fill(figure, {
      decade: name(decade),
      count: whole(now.count),
      'us-share': share(now.us, now.count),
      'south-share': share(now.south, now.count),
    });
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
    slider.value = 0;
    draw();
    timer = setInterval(() => {
      if (Number(slider.value) >= decades - 1) {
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
