// Figures that are stepped through, and the small helpers every figure shares.
//
// A figure's words are in the page (index.html), not here. Its captions are an
// <ol class="steps">: each <li> is one state of the picture, and the button
// that leads to a step is the <button class="step-do"> at the start of its
// <li>. Numbers that are worked out from the data are <span data-value="name">
// in the page, and the figure's code fills them in with fill().

import { createChart, formatNumber, readTheme } from '../chart.js';
import { isNumber } from '../stats.js';

export const DEGREES = '\u00a0°C';
export const TWEEN_MS = 650;
const FADE_MS = 320;

export const signed = (value, decimals = 2) => `${formatNumber(value, decimals, { sign: true })}${DEGREES}`;
export const plain = (value, decimals = 1) => `${formatNumber(value, decimals)}${DEGREES}`;
export const whole = (value) => Math.round(value).toLocaleString('en-US');
export const yearsFrom = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
export const numbers = (values) => values.map((value) => (isNumber(value) ? value : null));

export function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

/** Put computed numbers into the page: every [data-value="name"] inside `root` gets values[name]. */
export function fill(root, values) {
  for (const node of root.querySelectorAll('[data-value]')) {
    const words = values[node.dataset.value];
    if (words !== undefined && node.textContent !== String(words)) node.textContent = words;
  }
}

/** Show only the listed keys of a figure's legend. The keys and their names are written in the page. */
export function showKeys(figure, keys) {
  for (const item of figure.querySelectorAll('.legend-item[data-key]')) item.hidden = !keys.includes(item.dataset.key);
}

/**
 * Words that depend on the state of a figure are written in the page once
 * for each state, marked data-when="group:state". Show the ones for this
 * state of the group and hide the group's others.
 */
export function when(figure, group, state) {
  const wanted = `${group}:${state}`;
  for (const node of figure.querySelectorAll('[data-when]')) {
    const states = node.dataset.when.split(/\s+/);
    if (states.some((each) => each.startsWith(`${group}:`))) node.hidden = !states.includes(wanted);
  }
}

/** What the page calls a legend key, for readouts that name the same line. */
export function keyName(figure, key) {
  const item = figure.querySelector(`.legend-item[data-key="${key}"]`);
  return item ? item.textContent.replace(/\s+/g, ' ').trim() : key;
}

/** The colour roles of the stylesheet that chart.js does not read for itself. */
export function readPalette() {
  const style = getComputedStyle(document.documentElement);
  const role = (name) => style.getPropertyValue(name).trim();
  return {
    ...readTheme(),
    truth: role('--truth'),
    estimate: role('--estimate'),
    estimateWash: role('--estimate-wash'),
    context: role('--context'),
    mark: role('--mark'),
    places: [1, 2, 3].map((place) => role(`--place-${place}`)),
    wash: role('--wash'),
    rule: role('--rule'),
  };
}

export const prefersStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Call frame(t) with t running from 0 to 1. Returns finish(), which jumps to the end at once. */
export function tween(frame, duration = TWEEN_MS) {
  if (prefersStill()) {
    frame(1);
    return () => {};
  }
  const start = performance.now();
  let request = null;
  let done = false;
  const tick = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    frame(t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);
    if (t < 1) request = requestAnimationFrame(tick);
    else done = true;
  };
  request = requestAnimationFrame(tick);
  return () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(request);
    frame(1);
  };
}

/**
 * A chart part of the way from model `a` to model `b`: lines with the same id
 * and length move point by point. Everything else is `b`'s. The two must
 * share a y axis.
 */
export function between(a, b, t) {
  const mix = (from, to) => (isNumber(from) && isNumber(to) ? from + (to - from) * t : to);
  return {
    ...b,
    bands: [],
    marks: [],
    notes: [],
    layers: b.layers.map((layer) => {
      const from = a.layers.find((other) => other.id === layer.id);
      if (!from || from.values.length !== layer.values.length) return layer;
      return { ...layer, values: layer.values.map((value, i) => mix(from.values[i], value)) };
    }),
    spans: (b.spans || []).map((span, i) => {
      const from = (a.spans || [])[i];
      return from ? { ...span, from: mix(from.from, span.from), to: mix(from.to, span.to) } : span;
    }),
  };
}

/** Make `change` to what `stage` shows while the old picture fades out over the new one. Returns finish(). */
export function crossFade(stage, change) {
  if (prefersStill() || !stage.animate) {
    change();
    return () => {};
  }
  const ghost = stage.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  for (const node of ghost.querySelectorAll('[id]')) node.removeAttribute('id');
  Object.assign(ghost.style, {
    top: `${stage.offsetTop}px`, left: `${stage.offsetLeft}px`, width: `${stage.offsetWidth}px`, height: `${stage.offsetHeight}px`,
  });
  stage.after(ghost);
  change();
  const fade = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out' });
  const remove = () => ghost.remove();
  fade.finished.then(remove, remove);
  return () => fade.finish();
}

/**
 * Turn a figure's list of captions into a stepper. `show(index, from)` draws
 * state `index`; `from` is the state it came from, or null when the picture
 * should simply be drawn (first time, a restart, a new theme).
 *
 * Returns { redraw, index }.
 *
 * Between the picture and its caption a row of marks shows how far through
 * the figure the reader is. Back and the button for the next step sit under
 * the caption and do not move, so the next step is always under the thumb.
 */
export function stepper(figure, show) {
  const list = figure.querySelector('.steps');
  const captions = [...list.children];
  const last = captions.length - 1;
  // The button that leads to each step is written at the start of that step's caption.
  const leads = captions.map((caption) => caption.querySelector(':scope > .step-do'));

  const text = element('div', { className: 'step-text' });
  list.replaceWith(text);
  text.append(list);
  list.classList.add('is-stepped');

  const count = element('span', { className: 'step-count' });
  const pips = captions.map(() => element('span'));
  const marks = element('span', { className: 'step-pips' }, pips);
  marks.setAttribute('aria-hidden', 'true');
  const back = element('button', { type: 'button', className: 'btn step-back', textContent: 'Back' });
  const again = element('button', { type: 'button', className: 'step-quiet step-again', textContent: 'Start again' });
  const live = element('p', { className: 'visually-hidden' });
  live.setAttribute('aria-live', 'polite');
  text.before(element('div', { className: 'step-progress' }, [marks, count]));
  const row = element('div', { className: 'step-row' }, [back, ...leads.filter(Boolean), again]);
  for (const lead of leads) if (lead) lead.classList.add('primary', 'step-next');
  text.after(row, live);

  let index = 0;

  const paint = (from, announce) => {
    captions.forEach((caption, i) => {
      caption.classList.toggle('current', i === index);
      caption.setAttribute('aria-hidden', String(i !== index));
    });
    count.textContent = `Step ${index + 1} of ${captions.length}`;
    pips.forEach((pip, i) => {
      pip.className = i === index ? 'is-current' : i < index ? 'is-seen' : '';
    });
    leads.forEach((lead, i) => {
      if (lead) lead.hidden = i !== index + 1;
    });
    again.hidden = index !== last;
    back.disabled = index === 0;
    figure.dataset.step = index + 1;
    when(figure, 'step', index + 1);
    show(index, from);
    if (announce) live.textContent = captions[index].textContent.replace(/\s+/g, ' ').trim();
  };

  // A step changes the picture. If the reader has scrolled it off the top of the
  // screen to reach the button, bring it back, as long as the button stays in sight too.
  const keepInView = () => {
    const bounds = figure.getBoundingClientRect();
    const clear = 16;
    if (bounds.top >= clear || bounds.height > window.innerHeight - clear - 64) return;
    window.scrollBy({ top: bounds.top - clear, behavior: prefersStill() ? 'auto' : 'smooth' });
  };

  const go = (next) => {
    if (next < 0 || next > last || next === index) return;
    const from = index;
    index = next;
    paint(from, true);
    const target = index === last ? again : leads[index + 1];
    if (document.activeElement && row.contains(document.activeElement)) target?.focus({ preventScroll: true });
    keepInView();
  };
  leads.forEach((lead, i) => lead?.addEventListener('click', () => go(i)));
  back.addEventListener('click', () => go(index - 1));
  again.addEventListener('click', () => {
    index = 0;
    paint(null, true);
    leads[1]?.focus({ preventScroll: true });
    keepInView();
  });

  return {
    redraw: () => paint(null, false),
    get index() {
      return index;
    },
  };
}

/**
 * A stepped figure whose picture is one line chart. `build(theme)` returns
 * { models, how, values }, or null while the data is still on its way: a
 * chart model for each step (each may carry `keys`, the legend keys to show),
 * how each step is reached ('tween', 'fade' or 'cut'), and the numbers the
 * captions quote. Returns { steps, draw, after, chart }.
 */
export function chartFigure(figure, build, { shape = { ratio: 0.5, least: 250, most: 390 }, label = '' } = {}) {
  const stage = figure.querySelector('.stage');
  stage.querySelector('.plot-message')?.remove();
  const mount = element('div', { className: 'plot' });
  stage.append(mount);
  const chart = createChart(mount, { label: label || figure.dataset.label || '', shape });
  let finish = () => {};
  let extras = () => {};

  const draw = (model, theme) => {
    chart.update(model, theme);
    if (model.keys) showKeys(figure, model.keys);
  };

  const steps = stepper(figure, (index, from) => {
    finish();
    finish = () => {};
    const theme = readPalette();
    const built = build(theme);
    if (!built) return;
    fill(figure, built.values || {});
    const to = built.models[index];
    // Going back undoes the step just left, the same way it was made.
    const kind = from === null ? 'cut' : built.how[Math.max(from, index)];
    if (kind === 'tween') {
      const start = built.models[from];
      if (to.keys) showKeys(figure, to.keys);
      finish = tween((t) => chart.update(t === 1 ? to : between(start, to, t), theme));
    } else if (kind === 'fade') {
      finish = crossFade(stage, () => draw(to, theme));
    } else {
      draw(to, theme);
    }
    extras(index, built, theme);
  });

  return {
    steps,
    draw,
    chart,
    /** Called after each step is drawn, for a figure with something besides the chart to update. */
    after(callback) {
      extras = callback;
    },
  };
}

/** A plain line chart in a figure's stage, with no steps. Returns the chart. */
export function plainChart(figure, { shape = { ratio: 0.5, least: 250, most: 390 }, stage = null } = {}) {
  const holder = stage || figure.querySelector('.stage');
  holder.querySelector('.plot-message')?.remove();
  const mount = element('div', { className: 'plot' });
  holder.append(mount);
  return createChart(mount, { label: figure.dataset.label || '', shape });
}
