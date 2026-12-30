// The story page. Each <figure data-figure="name"> is drawn by the function of
// that name below, the first time it comes near the screen, so that a reader
// who has just arrived is not made to wait for the last chapter's data.

import { loader } from './data.js';
import { yearOfReadings } from './figures/thermometer.js';
import { threeClimates } from './figures/anomalies.js';
import { network } from './figures/network.js';
import { breakFigure } from './figures/homogenization.js';
import { correlation } from './figures/correlation.js';
import { withheld } from './figures/withheld.js';
import { seaSurface } from './figures/ocean.js';
import { record } from './figures/record.js';
import { fill } from './stepper.js';
import {
  swAnomaly, swAverage, swFirst, swWorld,
} from './sw/beginnings.js';
import {
  swBreaks, swGrid, swMove, swRegions,
} from './sw/faults.js';
import {
  swCorrelation, swHide, swReveal, swShift,
} from './sw/gaps.js';
import {
  swAnswer, swFleet, swLadder, swScenarios, swSea,
} from './sw/answer.js';
import { quotes } from './sw/quote.js';

const FIGURES = {
  // Simple World: drawn from the model's output in data/simpleworld*.json.
  'sw-world': swWorld,
  'sw-first': swFirst,
  'sw-average': swAverage,
  'sw-anomaly': swAnomaly,
  'sw-move': swMove,
  'sw-breaks': swBreaks,
  'sw-regions': swRegions,
  'sw-grid': swGrid,
  'sw-shift': swShift,
  'sw-correlation': swCorrelation,
  'sw-hide': swHide,
  'sw-reveal': swReveal,
  'sw-sea': swSea,
  'sw-fleet': swFleet,
  'sw-answer': swAnswer,
  'sw-ladder': swLadder,
  'sw-scenarios': swScenarios,
  // Earth: drawn from the measurements.
  'year-of-readings': yearOfReadings,
  'three-climates': threeClimates,
  network,
  break: breakFigure,
  correlation,
  withheld,
  sst: seaSurface,
  record,
};

const load = loader('data/');
const mounted = [];

// The numbers the prose quotes about Simple World.
load('simpleworld').then((world) => fill(document.getElementById('content'), quotes(world))).catch((error) => console.error(error));

function mount(figure) {
  const draw = FIGURES[figure.dataset.figure];
  if (!draw || figure.dataset.mounted) return;
  figure.dataset.mounted = 'true';
  Promise.resolve()
    .then(() => draw(figure, { load }))
    .then((handle) => {
      if (handle && handle.redraw) mounted.push(handle);
    })
    .catch((error) => {
      console.error(`Figure "${figure.dataset.figure}" could not be drawn`, error);
      const message = figure.querySelector('.plot-message') || figure.querySelector('.stage');
      if (message) message.textContent = 'This figure’s data didn’t load. Reload the page to try again.';
    });
}

const figures = [...document.querySelectorAll('figure[data-figure]')];
if ('IntersectionObserver' in window) {
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      watcher.unobserve(entry.target);
      mount(entry.target);
    }
  }, { rootMargin: '900px 0px' });
  for (const figure of figures) watcher.observe(figure);
} else {
  figures.forEach(mount);
}

/* ---------- Light and dark ---------- */

const toggle = document.getElementById('theme-toggle');
const isDark = () => {
  const chosen = document.documentElement.dataset.theme;
  return chosen ? chosen === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
};
const redrawAll = () => mounted.forEach((handle) => handle.redraw());
if (toggle) {
  const label = () => {
    toggle.textContent = isDark() ? 'Light' : 'Dark';
    toggle.setAttribute('aria-label', isDark() ? 'Switch to light colours' : 'Switch to dark colours');
  };
  label();
  toggle.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch (error) { /* private browsing */ }
    label();
    redrawAll();
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    label();
    redrawAll();
  });
}

/* ---------- The list of chapters in the margin ---------- */

const rail = document.getElementById('rail');
if (rail && 'IntersectionObserver' in window) {
  const links = new Map([...rail.querySelectorAll('a')].map((link) => [link.getAttribute('href').slice(1), link]));
  const chapters = [...document.querySelectorAll('.chapter')];
  const visible = new Set();
  const update = () => {
    // The current chapter is the last one whose top has passed the middle of the screen.
    let current = null;
    for (const chapter of chapters) if (chapter.getBoundingClientRect().top < window.innerHeight * 0.5) current = chapter;
    for (const [id, link] of links) {
      if (current && current.id === id) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    rail.classList.toggle('is-shown', Boolean(current) && visible.size > 0);
  };
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) visible.add(entry.target);
      else visible.delete(entry.target);
    }
    update();
  }, { rootMargin: '-10% 0px -10% 0px' });
  chapters.forEach((chapter) => watcher.observe(chapter));
  window.addEventListener('scroll', update, { passive: true });
}
