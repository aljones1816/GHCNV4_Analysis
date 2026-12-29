// The walkthrough: a lesson in four parts. Each figure starts on the
// "before", and the reader presses a button, named for what it does, to cause
// each "after". The words, captions included, are in index.html; this file
// draws the pictures and moves them from one step to the next. The arithmetic
// is in explain-data.js and stats.js.

import { createChart, formatNumber, readTheme, svgElement } from './chart.js';
import {
  BASELINE, FLEET_BIASES, STATIONS, anomaliesFrom, averageAcross, boxAverages, boxShape, correctedFleet, inventedOcean, jumpAt,
  knownRegion, measuredByFleet, monthlyReadings, movedStation, noise, regionEstimates, removeJump, yearlyRecords,
} from './explain-data.js';
import { binColor } from './map.js';
import { difference, isNumber, linearTrend, periodMeans, rebaselineMonthly, roundsApart } from './stats.js';

const EN_DASH = '\u2013';
const MINUS = '\u2212';
const PLUS_MINUS = '\u00b1';
const DEGREES = '\u00a0°C';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

// Short enough that a chart, its caption and its button share a phone screen.
const SHAPE = { ratio: 0.44, least: 210, most: 300 };
const TWEEN_MS = 450;
const FADE_MS = 250;

const signed = (value, decimals = 2) => `${formatNumber(value, decimals, { sign: true })}${DEGREES}`;
const plain = (value, decimals = 1) => `${formatNumber(value, decimals)}${DEGREES}`;
const yearsFrom = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);
const extent = (lists) => [Math.min(...lists.flat()), Math.max(...lists.flat())];

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

/* ---------- Moving from one step to the next ---------- */

const prefersStill = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Call frame(t) with t running from 0 to 1. Returns finish(), which jumps to
 * the end at once. Readers who ask for less motion get the end state only.
 */
function tween(frame) {
  if (prefersStill()) {
    frame(1);
    return () => {};
  }
  const start = performance.now();
  let request = null;
  let done = false;
  const tick = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / TWEEN_MS));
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
 * A chart part of the way from model `a` to model `b`: lines with the same
 * id and length move point by point, and shaded spans slide. Everything
 * else is `b`'s. The two must share a y axis.
 */
function between(a, b, t) {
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
function crossFade(stage, change) {
  if (prefersStill() || !stage.animate) {
    change();
    return () => {};
  }
  const ghost = stage.cloneNode(true);
  ghost.classList.add('ghost');
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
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

/* ---------- The stepped figure ---------- */

/**
 * Turn a figure's list of captions into a stepper. Each <li> is one state of
 * the picture, and its data-do is the label of the button that leads to it.
 * `show(index, from)` draws state `index`; `from` is the state it came from,
 * or null when the picture should simply be drawn (first time, a restart, a
 * new theme).
 *
 * A figure that ends with something for the reader to try passes `play`, the
 * element holding those controls. On the last step it takes the button's
 * place, and what the reader finds out is put where the caption was with
 * say(). Returns { redraw, enable, fill, say }.
 *
 * Between the picture and its caption a row of marks shows how far through
 * the figure the reader is. Back and the button for the next step sit under
 * the caption and never move, so the next step is always under the thumb.
 *
 * A step can ask the reader to guess what it will show before they press its
 * button: its <li> carries data-predict="Question|First answer|Second|Third"
 * and data-outcome, the number of the answer that is right, counting from 0.
 * Guessing is optional, and the button works either way.
 */
// Told when a figure has been stepped through to its end, so the page can keep the reader's place.
let whenDone = () => {};

function stepper(figure, show, play = null) {
  const list = figure.querySelector('.steps');
  const captions = [...list.children];
  const last = captions.length - 1;
  // The captions sit on top of one another, so the block is as tall as the
  // longest and the button below it never moves.
  const own = element('p', { className: 'step-own' });
  const text = element('div', { className: 'step-text' });
  list.replaceWith(text);
  text.append(list, own);
  list.classList.add('is-stepped');

  const count = element('span', { className: 'step-count' });
  const pips = captions.map(() => element('span'));
  const marks = element('span', { className: 'step-pips' }, pips);
  marks.setAttribute('aria-hidden', 'true');
  const back = element('button', { type: 'button', className: 'quiet-button step-back', textContent: 'Back' });
  const again = element('button', { type: 'button', className: 'step-quiet', textContent: 'Start again' });
  const next = element('button', { type: 'button', className: 'quiet-button step-next' });
  const live = element('p', { className: 'visually-hidden' });
  live.setAttribute('aria-live', 'polite');
  text.before(element('div', { className: 'step-progress' }, [marks, count, again]));
  const row = element('div', { className: 'step-row' }, [back, next]);
  if (play) {
    play.classList.add('step-play');
    row.append(play);
  }
  const predict = element('div', { className: 'predict', hidden: true });
  figure.append(row, predict, live);

  let index = 0;
  let enabled = true;
  const guesses = new Map();
  const askedBy = (caption) => {
    if (!caption || !caption.dataset.predict) return null;
    const [question, ...options] = caption.dataset.predict.split('|');
    return { question, options, outcome: Number(caption.dataset.outcome) };
  };
  const lower = (words) => words[0].toLowerCase() + words.slice(1);

  /** Under the button: the guess the next step asks for, or what came of the guess made for this one. */
  const paintPrediction = () => {
    const ahead = askedBy(captions[index + 1]);
    const behind = askedBy(captions[index]);
    if (ahead) {
      const choices = ahead.options.map((option, i) => {
        const button = element('button', { type: 'button', className: 'quiet-button', textContent: option });
        button.setAttribute('aria-pressed', String(guesses.get(index + 1) === i));
        button.addEventListener('click', () => {
          guesses.set(index + 1, i);
          paintPrediction();
          predict.querySelectorAll('button')[i].focus();
        });
        return button;
      });
      const group = element('div', { className: 'control-row choices' }, choices);
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', 'Your guess');
      predict.replaceChildren(element('span', { className: 'predict-question' }, [
        element('strong', { textContent: 'A guess first, if you like. ' }), ahead.question,
      ]), group);
    } else if (behind && guesses.has(index)) {
      const guess = guesses.get(index);
      const verdict = guess === behind.outcome ? 'That is what happened.' : `What happened: ${lower(behind.options[behind.outcome])}.`;
      predict.replaceChildren(element('p', { className: 'predict-outcome' }, [
        `You expected: ${lower(behind.options[guess])}. `, element('strong', { textContent: verdict }),
      ]));
    }
    predict.hidden = !ahead && !(behind && guesses.has(index));
  };

  const say = (words) => {
    own.textContent = words || '';
    text.classList.toggle('has-own', Boolean(words));
    if (words) live.textContent = words;
  };

  const paint = (from, announce) => {
    const playing = Boolean(play) && index === last;
    captions.forEach((caption, i) => {
      caption.classList.toggle('current', i === index);
      caption.setAttribute('aria-hidden', String(i !== index));
    });
    say(null);
    count.textContent = `Step ${index + 1} of ${captions.length}`;
    pips.forEach((pip, i) => {
      pip.className = i === index ? 'is-current' : i < index ? 'is-seen' : '';
    });
    again.hidden = !playing;
    next.hidden = playing;
    if (play) play.hidden = !playing;
    next.textContent = index === last ? 'Start again' : captions[index + 1].dataset.do;
    next.classList.toggle('share-button', index !== last);
    for (const button of [next, again]) button.disabled = !enabled;
    back.disabled = !enabled || index === 0;
    figure.dataset.step = index + 1;
    show(index, from);
    paintPrediction();
    if (announce) {
      const outcome = predict.querySelector('.predict-outcome');
      live.textContent = `${captions[index].textContent.replace(/\s+/g, ' ').trim()}${outcome ? ` ${outcome.textContent}` : ''}`;
    }
  };

  // A step changes the picture. If the reader has scrolled it off the top of the
  // screen to reach the button, bring it back, as long as the button stays in sight too.
  const keepInView = () => {
    const bounds = figure.getBoundingClientRect();
    const clear = 60;
    if (bounds.top >= clear || bounds.height > window.innerHeight - clear - 64) return;
    window.scrollBy({ top: bounds.top - clear, behavior: prefersStill() ? 'auto' : 'smooth' });
  };

  const restart = () => {
    guesses.clear();
    index = 0;
    paint(null, true);
    next.focus({ preventScroll: true });
    keepInView();
  };
  next.addEventListener('click', () => {
    if (index === last) {
      restart();
      return;
    }
    const from = index;
    index += 1;
    paint(from, true);
    // The reader's own controls take over where the button was.
    if (play && index === last) play.querySelector('button, input')?.focus({ preventScroll: true });
    if (index === last) whenDone(figure);
    keepInView();
  });
  back.addEventListener('click', () => {
    if (index === 0) return;
    const from = index;
    index -= 1;
    paint(from, true);
    // Back switches itself off on the first step; keep the keyboard somewhere useful.
    if (index === 0 || from === last) next.focus({ preventScroll: true });
    keepInView();
  });
  again.addEventListener('click', restart);

  return {
    redraw: () => paint(null, false),
    enable(on) {
      enabled = on;
    },
    say,
    /** Put computed numbers into the captions: every [data-value="name"] gets values[name]. */
    fill(values) {
      for (const node of figure.querySelectorAll('[data-value]')) {
        const words = values[node.dataset.value];
        if (words !== undefined) node.textContent = words;
      }
    },
  };
}

/** The key to a chart's lines, rebuilt for each step: [{ name, color, style }], where style may be 'thin', 'dashed', 'long' or 'dot'. */
function showKeys(holder, keys) {
  holder.replaceChildren(...keys.map((key) => {
    const mark = element('span', { className: `legend-key ${key.style || ''}` });
    mark.style.setProperty('--key', key.color);
    return element('span', { className: 'legend-item' }, [mark, key.name]);
  }));
}

/**
 * A stepped figure whose picture is one line chart. `build(theme)` returns
 * { models, how, values }, or null while the site's data is still on its way:
 * a chart model for each step (each may carry `keys` for the legend), how
 * each step is reached ('tween', 'fade' or 'cut'), and the numbers the
 * captions quote. Returns the stepper, with draw(model, theme) and after()
 * for a figure that has a control of its own.
 */
function chartFigure(figure, source, build, play = null) {
  const stage = figure.querySelector('.stage');
  const message = figure.querySelector('.plot-message');
  const legend = figure.querySelector('.legend');
  const mount = element('div', { className: 'plot' });
  stage.append(mount);
  const chart = createChart(mount, { label: '', shape: SHAPE });
  let finish = () => {};
  let extras = () => {};

  const draw = (model, theme) => {
    chart.update(model, theme);
    if (legend) showKeys(legend, model.keys || []);
  };

  const steps = stepper(figure, (index, from) => {
    finish();
    finish = () => {};
    const theme = readTheme();
    const built = build(theme);
    stage.hidden = !built;
    if (legend) legend.hidden = !built;
    if (message) {
      message.hidden = Boolean(built);
      message.textContent = source && source.failed()
        ? 'The temperature data didn’t load. Reload the page to try again.'
        : 'Loading temperature data…';
    }
    if (!built) return;
    steps.fill(built.values || {});
    const to = built.models[index];
    // Going back undoes the step just left, the same way it was made.
    const kind = from === null ? 'cut' : built.how[Math.max(from, index)];
    if (kind === 'tween') {
      const start = built.models[from];
      if (legend) showKeys(legend, to.keys || []);
      finish = tween((t) => chart.update(t === 1 ? to : between(start, to, t), theme));
    } else if (kind === 'fade') {
      finish = crossFade(stage, () => draw(to, theme));
    } else {
      draw(to, theme);
    }
    extras(index, built, theme);
  }, play);

  return {
    steps,
    draw,
    /** Called after each step is drawn, for a figure with something besides the chart to update. */
    after(callback) {
      extras = callback;
    },
  };
}

/** One value per year for one of the site's series, on a chosen baseline: the whole globe unless another region is named. */
function globalYearly(data, id, baseline, region = 'combined') {
  const count = data.last_complete_year - data.first_year + 1;
  return periodMeans(rebaselineMonthly(data.monthly[region][id], data.first_year, baseline), count, ALL_MONTHS);
}

/** How much a fitted line rises from its first year to its last. */
const riseAlong = (fit) => (fit.perDecade * (fit.lastYear - fit.firstYear)) / 10;

/**
 * Shading between a line and the level it is measured from: warm where the
 * line is above it, cool where it is below. A point is added wherever the two
 * cross, so that each colour stops exactly at the crossing.
 */
function gapBands(xs, values, level, theme) {
  const at = [];
  const line = [];
  const floor = [];
  xs.forEach((x, i) => {
    at.push(x);
    line.push(values[i]);
    floor.push(level[i]);
    if (i === xs.length - 1) return;
    const here = values[i] - level[i];
    const next = values[i + 1] - level[i + 1];
    if (here * next >= 0) return;
    const part = here / (here - next);
    const crossing = level[i] + part * (level[i + 1] - level[i]);
    at.push(x + part * (xs[i + 1] - x));
    line.push(crossing);
    floor.push(crossing);
  });
  return [
    { xs: at, color: theme.map.warm[2], low: floor, high: line.map((value, i) => Math.max(value, floor[i])), opacity: 0.45 },
    { xs: at, color: theme.map.cool[2], low: line.map((value, i) => Math.min(value, floor[i])), high: floor, opacity: 0.45 },
  ];
}

/** Whichever of the theme's ink and surface reads better on a fill given as #rrggbb. */
function textOn(fill, theme) {
  const luminance = (hex) => {
    const match = /^#([0-9a-f]{6})$/i.exec(hex);
    if (!match) return null;
    const [r, g, b] = [0, 2, 4]
      .map((at) => parseInt(match[1].slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [on, ink, surface] = [fill, theme.ink, theme.surface].map(luminance);
  if (on === null || ink === null || surface === null) return theme.ink;
  const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return contrast(on, ink) >= contrast(on, surface) ? theme.ink : theme.surface;
}

/* ---------- 1. An anomaly is a reading compared with what is usual ---------- */

function anomalyFigure(root) {
  const figure = root.querySelector('#fig-anomaly');
  const FIRST = 2016;
  const YEARS = 5;
  const [mountain, coast, desert] = STATIONS.map((station) => monthlyReadings(station, YEARS));
  const xs = Array.from({ length: YEARS * 12 }, (_, i) => FIRST + Math.floor(i / 12) + ((i % 12) + 0.5) / 12);
  const labels = xs.map((_, i) => `${MONTHS[i % 12]} ${FIRST + Math.floor(i / 12)}`);
  const zero = xs.map(() => 0);
  // The month the sum is done on: the village's most unusual one.
  const at = mountain.anomalies.indexOf(Math.max(...mountain.anomalies));
  const month = FULL_MONTHS[at % 12];
  // The readings need thirty degrees of axis. The anomalies fit in six.
  const WIDE = [-10, 20];
  const CLOSE = [-3, 3];
  const number = (value) => formatNumber(value, 1);

  const { steps } = chartFigure(figure, null, (theme) => {
    const shared = { xs, labels, domain: [FIRST, FIRST + YEARS], pointNoun: 'month' };
    const reading = { name: 'Reading', color: theme.series.raw };
    const usual = { name: 'Usual for the month', color: theme.series.adjusted, style: 'dashed' };
    const anomaly = { name: 'Anomaly', color: theme.series.raw };
    const anomalyRow = { ...anomaly, values: mountain.anomalies, format: (value) => signed(value, 1) };
    const readings = {
      ...shared,
      label: 'Line chart of five years of monthly readings at an invented mountain village.',
      range: WIDE,
      format: plain,
      layers: [{ id: 'line', color: theme.series.raw, kind: 'annual', values: mountain.readings }],
      rows: [{ ...reading, values: mountain.readings }],
      keys: [reading],
    };
    const withUsual = {
      ...readings,
      label: 'The same readings beside what is usual for each month. One October is marked: it read 2.1 degrees above usual.',
      bands: gapBands(xs, mountain.readings, mountain.usual, theme),
      layers: [{ id: 'level', color: theme.series.adjusted, kind: 'annual', values: mountain.usual, dashed: true }, ...readings.layers],
      rows: [...readings.rows, { ...usual, values: mountain.usual }, { ...anomalyRow, color: 'transparent', mark: false }],
      marks: [{ x: xs[at], y: mountain.readings[at], color: theme.series.raw }],
      notes: [{
        x: xs[at], y: mountain.readings[at], over: WIDE[1] - 3,
        text: `${number(mountain.readings[at])} ${MINUS} ${number(mountain.usual[at])} = ${formatNumber(mountain.anomalies[at], 1, { sign: true })}`,
      }],
      keys: [reading, usual],
    };
    const subtracted = {
      ...shared,
      label: 'The readings with the usual value taken away. On the same axis the line is nearly flat, close to zero.',
      range: WIDE,
      layers: [
        { id: 'level', color: theme.series.adjusted, kind: 'annual', values: zero, dashed: true },
        { id: 'line', color: theme.series.raw, kind: 'annual', values: mountain.anomalies },
      ],
      rows: [anomalyRow],
      keys: [anomaly],
    };
    const closer = {
      ...subtracted,
      label: 'The anomalies at the mountain village on a closer axis, mostly a little above zero.',
      range: CLOSE,
      bands: gapBands(xs, mountain.anomalies, zero, theme),
      layers: [subtracted.layers[1]],
    };
    const three = [
      { name: 'Mountain', color: theme.series.raw, values: mountain.anomalies },
      { name: 'Coast', color: theme.series.adjusted, values: coast.anomalies },
      { name: 'Desert', color: theme.series.giss, values: desert.anomalies },
    ];
    const together = {
      ...shared,
      label: 'The anomalies of all three invented stations on one axis, each within a few degrees of zero.',
      range: CLOSE,
      layers: three.map((line, i) => ({ id: `station-${i}`, color: line.color, kind: 'annual', values: line.values })).reverse(),
      rows: three.map((line) => ({ ...line, format: (value) => signed(value, 1) })),
      keys: three,
    };
    const [coldest, hottest] = extent([mountain.readings]);
    const [lowest, highest] = extent([mountain.anomalies]);
    return {
      models: [readings, withUsual, subtracted, closer, together],
      how: ['cut', 'fade', 'tween', 'fade', 'fade'],
      values: {
        coldest: plain(coldest),
        hottest: plain(hottest),
        month: `${month} ${FIRST + Math.floor(at / 12)}`,
        months: `${month}s`,
        read: plain(mountain.readings[at]),
        usual: plain(mountain.usual[at]),
        gap: signed(mountain.anomalies[at], 1),
        lowest: signed(lowest, 1),
        highest: signed(highest, 1),
        'others-coldest': plain(Math.min(...coast.readings, ...desert.readings)),
        'others-hottest': plain(Math.max(...coast.readings, ...desert.readings)),
      },
    };
  });
  return steps.redraw;
}

/* ---------- 2. A few stations, and what they can and cannot give ---------- */

function sampleFigure(root) {
  const figure = root.querySelector('#fig-sample');
  const part = (role) => figure.querySelector(`[data-role="${role}"]`);
  const region = knownRegion();
  const { columns, squares } = region;
  const all = squares.map((_, index) => index);
  const hottestFirst = [...all].sort((a, b) => squares[b].usual - squares[a].usual);
  const HOT = hottestFirst.slice(0, 8);
  const COLD = hottestFirst.slice(-8);
  const SPREAD = [1, 5, 19, 23, 25, 29, 43, 47];
  // Temperatures are coloured by how far they sit from the region's usual 15 °C,
  // anomalies on the steps the map of the data uses.
  const views = {
    reading: { id: 'reading', edges: [1, 3, 6, 9, 12], centre: 15 },
    anomaly: { id: 'anomaly', edges: [0.25, 0.75, 1.5, 2.5, 4], centre: 0 },
  };
  // What each step shows. The last is the reader's to change.
  const STATES = [
    { stations: [], view: 'reading', bars: 0 },
    { stations: HOT, view: 'reading', bars: 1, dim: true },
    { stations: HOT, view: 'anomaly', bars: 2 },
    { stations: COLD, view: 'anomaly', bars: 2 },
    { stations: COLD, view: 'anomaly', bars: 2, play: true },
  ];
  // The bars that show how far off each average is share one scale, this many degrees either way.
  const FARTHEST = 10;
  const chosen = new Set();
  let view = views.reading;
  let playing = false;
  let step = 0;
  let focusAt = 0;

  const grid = part('grid');
  grid.style.setProperty('--columns', columns);
  const cells = squares.map((square, index) => {
    const value = element('span', { className: 'square-value' });
    const button = element('button', { type: 'button', className: 'square' }, [value]);
    const facts = `${plain(square.reading)} this year, ${plain(square.usual)} usually, ${signed(square.anomaly, 1)} from usual`;
    button.title = facts.replace(/\u00a0/g, ' ');
    button.setAttribute('aria-label', `Row ${square.row + 1}, column ${square.column + 1}: ${facts}. Station`);
    button.addEventListener('click', () => {
      if (!playing) return;
      if (chosen.has(index)) chosen.delete(index);
      else chosen.add(index);
      focusAt = index;
      draw(true);
    });
    return { square, button, value };
  });
  grid.replaceChildren(...cells.map(({ button }) => button));

  // One stop for the Tab key; the arrow keys move from square to square.
  grid.addEventListener('keydown', (event) => {
    const moves = { ArrowUp: -columns, ArrowDown: columns, ArrowLeft: -1, ArrowRight: 1 };
    const from = cells.findIndex(({ button }) => button === document.activeElement);
    if (from === -1 || !moves[event.key]) return;
    event.preventDefault();
    const to = from + moves[event.key];
    const sameRow = Math.floor(to / columns) === Math.floor(from / columns);
    if (to < 0 || to >= cells.length || (Math.abs(moves[event.key]) === 1 && !sameRow)) return;
    cells[from].button.tabIndex = -1;
    cells[to].button.tabIndex = 0;
    cells[to].button.focus();
    focusAt = to;
  });

  // The two bars are built once and then moved, so that their changes can be watched.
  const bar = (name) => {
    const said = element('strong');
    const fill = element('span', { className: 'miss-bar' });
    const off = element('span', { className: 'miss-off' });
    const row = element('div', { className: 'miss' }, [
      element('span', { className: 'miss-text' }, [element('span', { className: 'miss-name', textContent: name }), said]),
      element('span', { className: 'miss-track' }, [fill]),
      off,
    ]);
    return { row, said, fill, off };
  };
  const title = element('p', { className: 'miss-title' });
  const bars = [bar('Temperatures'), bar('Anomalies')];
  part('misses').replaceChildren(title, ...bars.map(({ row }) => row));
  const setBar = ({ said, fill, off }, value, error, offBy) => {
    const share = (Math.min(FARTHEST, Math.abs(error)) / FARTHEST) * 50;
    said.textContent = value;
    fill.style.setProperty('--from', `${error < 0 ? 50 - share : 50}%`);
    fill.style.setProperty('--size', `${share}%`);
    off.textContent = offBy;
  };

  const play = element('div', { className: 'control-row choices' });
  const place = (name, list) => {
    const button = element('button', { type: 'button', className: 'quiet-button', textContent: name });
    button.addEventListener('click', () => {
      chosen.clear();
      for (const index of list) chosen.add(index);
      draw(true);
    });
    return button;
  };
  play.append(place('Spread out', SPREAD), place('Clear', []));

  /** Draw the grid and the bars. `tell` puts what the reader's own stations show where the caption was. */
  const draw = (tell = false) => {
    const theme = readTheme();
    const state = STATES[step];
    grid.classList.toggle('dim', Boolean(state.dim));
    grid.classList.toggle('playing', playing);
    for (const [index, { square, button, value }] of cells.entries()) {
      const has = chosen.has(index);
      const fill = binColor(square[view.id] - view.centre, view.edges, theme.map);
      button.style.setProperty('--fill', fill);
      button.style.setProperty('--on-fill', textOn(fill, theme));
      button.classList.toggle('has-station', has);
      button.setAttribute('aria-pressed', String(has));
      button.setAttribute('aria-disabled', String(!playing));
      button.tabIndex = playing && index === focusAt ? 0 : -1;
      value.textContent = formatNumber(square[view.id], 1, { sign: view.id === 'anomaly' });
    }

    const { truth, reading, anomaly } = regionEstimates(region, [...chosen]);
    const count = chosen.size;
    const one = count === 1;
    // How far off, worked out from the numbers as shown, so they always add up for the reader.
    const shown = (value, decimals) => Number(value.toFixed(decimals));
    const readingError = count ? shown(reading, 1) - shown(truth.reading, 1) : 0;
    const anomalyError = count ? shown(anomaly, 2) - shown(truth.anomaly, 2) : 0;
    const exact = (error, decimals) => Number(formatNumber(Math.abs(error), decimals)) === 0;
    const off = (error, decimals) => {
      if (!count) return '';
      return exact(error, decimals) ? 'spot on' : `${plain(Math.abs(error), decimals)} too ${error > 0 ? 'high' : 'low'}`;
    };
    const whose = playing ? 'your' : 'the';
    title.textContent = `How far from the truth ${one ? `is ${whose} station` : `are ${whose} ${count ? `${count} ` : ''}stations`}?`;
    setBar(bars[0], count ? plain(reading) : EN_DASH, readingError, off(readingError, 1));
    setBar(bars[1], count ? signed(anomaly) : EN_DASH, anomalyError, off(anomalyError, 2));
    const showing = playing ? 2 : state.bars;
    bars.forEach(({ row }, i) => row.classList.toggle('waiting', i >= showing));
    title.classList.toggle('waiting', showing === 0);

    if (!tell) return;
    if (!count) {
      steps.say('Tap a square to put a station on it.');
      return;
    }
    // Two short sentences, so that they fit where the caption was.
    const sentences = [];
    if (Math.abs(readingError) < 0.5) {
      sentences.push(one
        ? 'This station happens to sit in a square much like the region as a whole, so even its own temperature lands close.'
        : 'These stations happen to sit in squares that average out like the whole region, so even the straight average lands close.');
    } else {
      const [side, way] = readingError > 0 ? ['hotter', 'high'] : ['colder', 'low'];
      sentences.push(one
        ? `This station sits in a square ${side} than the region as a whole, so its temperature is ${plain(Math.abs(readingError))} too ${way}.`
        : `These stations sit in squares ${side} than the region as a whole, so their straight average is ${plain(Math.abs(readingError))} too ${way}.`);
    }
    const subject = one ? 'Its anomaly' : 'Their anomaly average';
    if (exact(anomalyError, 2)) {
      sentences.push(`${subject} lands on the truth.`);
    } else if (Math.abs(anomalyError) < 0.1) {
      sentences.push(`${subject} lands within ${plain(Math.abs(anomalyError), 2)} of the truth.`);
    } else {
      sentences.push(`${subject} is ${plain(Math.abs(anomalyError), 2)} too ${anomalyError > 0 ? 'high' : 'low'}: `
        + `the ${anomalyError > 0 ? 'south, which warmed a little less' : 'north, which warmed a little more'}, went unmeasured.`);
    }
    steps.say(sentences.join(' '));
  };

  const steps = stepper(figure, (index, from) => {
    const state = STATES[index];
    // A redraw for a new theme leaves the reader's own stations where they put them.
    const keep = from === null && playing && Boolean(state.play) && step === index;
    step = index;
    playing = Boolean(state.play);
    if (!keep) {
      chosen.clear();
      for (const square of state.stations) chosen.add(square);
      focusAt = state.stations[0] ?? 0;
    }
    view = views[state.view];
    draw(false);
  }, play);

  const hot = regionEstimates(region, HOT);
  const cold = regionEstimates(region, COLD);
  const out = (estimate) => plain(Math.abs(Number(estimate.reading.toFixed(1)) - Number(estimate.truth.reading.toFixed(1))));
  steps.fill({
    count: String(squares.length),
    'truth-reading': plain(hot.truth.reading),
    'truth-anomaly': plain(hot.truth.anomaly),
    'truth-anomaly-signed': signed(hot.truth.anomaly),
    'hot-reading': plain(hot.reading),
    'hot-off': out(hot),
    'hot-anomaly': signed(hot.anomaly),
    'cold-off': out(cold),
    'cold-anomaly': signed(cold.anomaly),
    swing: `${Math.round(hot.reading - cold.reading)}${DEGREES}`,
    'anomaly-swing': plain(Math.abs(hot.anomaly - cold.anomaly)),
  });
  return steps.redraw;
}

/* ---------- 3. Stations come and go ---------- */

function stationsFigure(root) {
  const figure = root.querySelector('#fig-stations');
  const FIRST = 1950;
  const LAST = 2020;
  const CLOSES = 1990;
  const years = yearsFrom(FIRST, LAST);
  const labels = years.map(String);
  const records = yearlyRecords(FIRST, LAST, 0.2);
  const reported = records.map((values, i) => (i === 0 ? values.map((value, j) => (years[j] < CLOSES ? value : null)) : values));
  const [coldest, hottest] = extent(records);
  const [lowest, highest] = extent(records.map((values) => anomaliesFrom(years, values, BASELINE)));
  // What the average of the readings does the moment the station goes, with the weather taken out.
  const before = CLOSES - 1 - FIRST;
  const jump = averageAcross(records.slice(1))[before] - averageAcross(records)[before];

  const { steps } = chartFigure(figure, null, (theme) => {
    const keys = [
      { name: 'Average of those reporting', color: theme.series.raw },
      { name: 'Each station', color: theme.secondary, style: 'thin' },
    ];
    // The line sits between the station's last year and the first year without it.
    const closing = [{ at: CLOSES - 0.5, label: 'Mountain closes' }];
    const model = (lists, more) => {
      const average = averageAcross(lists);
      return {
        xs: years,
        labels,
        domain: [FIRST, LAST],
        keys,
        layers: [
          ...lists.map((values, i) => ({ id: STATIONS[i].id, color: theme.secondary, kind: 'annual', values, faded: true })),
          { id: 'average', color: theme.series.raw, kind: 'annual', values: average },
        ],
        rows: [
          { name: 'Average', color: theme.series.raw, values: average },
          ...lists.map((values, i) => ({ name: STATIONS[i].short, color: theme.secondary, values })),
        ],
        ...more,
      };
    };
    const names = STATIONS.map((station, i) => ({ x: FIRST, y: records[i][0], text: station.short }));
    // Room above the hottest station for the name of the dashed line.
    const degrees = { range: [coldest - 1, hottest + 6], format: plain, notes: names };
    return {
      models: [
        model(records, { ...degrees, label: 'Line chart of yearly readings at three invented stations, and their average.' }),
        model(reported, {
          ...degrees,
          events: closing,
          label: 'The same chart with the mountain station ending in 1989. The average of the readings steps up by more than five degrees.',
        }),
        model(reported.map((values) => anomaliesFrom(years, values, BASELINE)), {
          range: [lowest - 0.2, highest + 0.2],
          events: closing,
          label: 'The same three stations as anomalies. Their average rises steadily and does not step when the mountain station ends.',
        }),
      ],
      how: ['cut', 'tween', 'fade'],
      values: { jump: plain(Math.abs(jump)), closes: String(CLOSES) },
    };
  });
  return steps.redraw;
}

/* ---------- 4. Grid boxes stop crowded places counting extra ---------- */

function boxesFigure(root) {
  const figure = root.querySelector('#fig-boxes');
  const part = (role) => figure.querySelector(`[data-role="${role}"]`);
  const MOST = 12;
  const boxes = [
    { name: 'Box A', change: 2.0, fill: '--map-warm-4' },
    { name: 'Box B', change: 1.0, fill: '--map-warm-3' },
    { name: 'Box C', change: 0.6, fill: '--map-warm-2' },
    { name: 'Box D', change: 0.4, fill: '--map-warm-1' },
  ];
  const STATES = [
    { stations: [1, 1, 1, 1], byBox: false },
    { stations: [MOST, 1, 1, 1], byBox: false },
    { stations: [MOST, 1, 1, 1], byBox: true },
  ];

  // Where a box's stations sit: the squares of a 5 x 5 grid in a shuffled order, each nudged off-centre.
  const places = (seed) => {
    const random = noise(seed);
    return Array.from({ length: 25 }, (_, i) => ({ order: random(), column: i % 5, row: Math.floor(i / 5) }))
      .sort((a, b) => a.order - b.order)
      .map(({ column, row }) => ({ left: 10 + column * 20 + 2 * random(), top: 10 + row * 20 + 2 * random() }));
  };

  const cells = boxes.map((box, index) => {
    const square = element('div', { className: 'box-square' });
    square.style.setProperty('--fill', `var(${box.fill})`);
    const dots = places(index + 1).slice(0, MOST).map(({ left, top }, i) => {
      const dot = element('span', { className: 'box-dot' });
      dot.style.left = `${left}%`;
      dot.style.top = `${top}%`;
      // Stations arrive one after another.
      dot.style.setProperty('--wait', `${Math.max(0, i - 1) * 45}ms`);
      return dot;
    });
    square.append(...dots);
    const count = element('p', { className: 'box-fact' });
    const cell = element('div', { className: 'box' }, [
      square,
      element('p', { className: 'box-name', textContent: box.name }),
      element('p', { className: 'box-fact', textContent: `Warmed ${plain(box.change)}` }),
      count,
    ]);
    return { cell, dots, count };
  });
  part('boxes').replaceChildren(...cells.map(({ cell }) => cell));
  const name = element('span', { className: 'box-answer-name' });
  const number = element('strong');
  part('answer').replaceChildren(name, number);

  const averages = (state) => boxAverages(boxes.map((box, i) => ({ ...box, stations: state.stations[i] })));
  const steps = stepper(figure, (index) => {
    const state = STATES[index];
    const { everyStation, everyBox } = averages(state);
    cells.forEach(({ dots, count }, i) => {
      const stations = state.stations[i];
      dots.forEach((dot, at) => dot.classList.toggle('away', at >= stations));
      const words = `${stations} station${stations === 1 ? '' : 's'}`;
      count.textContent = state.byBox ? 'Counts once' : words;
    });
    name.textContent = state.byBox ? 'Average of the four boxes' : 'Average of every station';
    number.textContent = signed(state.byBox ? everyBox : everyStation);
    figure.classList.toggle('by-box', state.byBox);
  });
  steps.fill({
    changes: boxes.map((box) => formatNumber(box.change, 1)).join(', ').replace(/, ([^,]*)$/, ' and $1'),
    even: signed(averages(STATES[0]).everyStation),
    crowded: signed(averages(STATES[1]).everyStation),
    boxed: signed(averages(STATES[2]).everyBox),
    added: String(MOST - 1),
    most: String(MOST),
    total: String(MOST + 3),
  });
  return steps.redraw;
}

/* ---------- Boxes near the poles are smaller: a picture to scale ---------- */

function areaPicture(root) {
  const figure = root.querySelector('#fig-area');
  const SIZE = 5;
  const EQUATOR = 2.5;
  const NORTH = 62.5;
  const svg = svgElement('svg', { viewBox: '0 0 360 180', role: 'img' });
  figure.querySelector('[data-role="plot"]').append(svg);
  svg.setAttribute('aria-label', 'Every 5° box on the globe drawn at its true width: widest at the equator and narrowing to a point at each pole. '
    + 'The row at the equator and the row at 60 to 65 degrees north are picked out.');

  // One row of 72 boxes for each 5° of latitude. A box keeps its height and
  // narrows with the cosine of its latitude, as it does on the globe.
  const rows = [];
  for (let lat = 90 - SIZE / 2; lat > -90; lat -= SIZE) {
    const width = SIZE * Math.cos((lat * Math.PI) / 180);
    let d = '';
    for (let column = 0; column < 360 / SIZE; column++) {
      const left = 180 + (column - 180 / SIZE) * width;
      d += `M${(left + width * 0.07).toFixed(2)},${(90 - lat - SIZE / 2 + 0.3).toFixed(2)}h${(width * 0.86).toFixed(2)}v${SIZE - 0.6}h${(-width * 0.86).toFixed(2)}z`;
    }
    rows.push({ lat, path: svgElement('path', { d }, svg) });
  }

  const km = (value) => `${Math.round(value).toLocaleString('en-US')}\u00a0km`;
  const north = boxShape(NORTH, SIZE);
  const values = {
    'equator-width': km(boxShape(EQUATOR, SIZE).heightKm),
    'north-width': km(north.widthKm),
    'north-share': `${Math.round(north.weight * 100)}%`,
  };
  for (const node of figure.querySelectorAll('[data-value]')) {
    if (values[node.dataset.value] !== undefined) node.textContent = values[node.dataset.value];
  }

  return () => {
    const theme = readTheme();
    for (const { lat, path } of rows) {
      const fill = { [EQUATOR]: theme.series.adjusted, [NORTH]: theme.series.raw }[lat];
      path.setAttribute('fill', fill || theme.axis);
    }
  };
}

/* ---------- 5. The baseline sets where zero is ---------- */

function baselineFigure(root, source) {
  const figure = root.querySelector('#fig-baseline');
  const LENGTH = 30;
  const STARTS = [1961, 1951, 1991];
  const slider = figure.querySelector('#baseline-start');
  const play = figure.querySelector('[data-role="own"]');
  const name = (start) => `${start}${EN_DASH}${start + LENGTH - 1}`;

  const modelFor = (data, start, theme, range) => {
    const first = data.first_year;
    const last = data.last_complete_year;
    const years = yearsFrom(first, last);
    const values = globalYearly(data, 'raw', [start, start + LENGTH - 1]);
    return {
      label: `Line chart of global temperature from unadjusted observations, measured from the ${name(start)} average.`,
      xs: years,
      labels: years.map(String),
      domain: [first, last],
      range,
      spans: [{ from: start, to: start + LENGTH - 1, label: 'Baseline' }],
      layers: [{ id: 'raw', color: theme.series.raw, kind: 'annual', values }],
      rows: [{ name: 'Unadjusted', color: theme.series.raw, values }],
    };
  };
  const built = (theme) => {
    const data = source.data();
    if (!data) return null;
    const first = data.first_year;
    const last = data.last_complete_year;
    // Hold the axis still across every baseline, so the line is seen to slide.
    const range = extent([globalYearly(data, 'raw', [first, first + LENGTH - 1]), globalYearly(data, 'raw', [last - LENGTH + 1, last])]);
    const models = STARTS.map((start) => modelFor(data, start, theme, range));
    const latest = (model) => signed(model.layers[0].values.at(-1));
    return {
      data,
      range,
      models,
      how: ['cut', 'tween', 'tween'],
      values: {
        last: String(last),
        'on-1961': latest(models[0]),
        'on-1951': latest(models[1]),
        'on-1991': latest(models[2]),
        slope: plain(linearTrend(models[0].xs, models[0].layers[0].values).perDecade, 2),
      },
    };
  };

  const { steps, draw, after } = chartFigure(figure, source, built, play);
  after((index, state) => {
    slider.min = state.data.first_year;
    slider.max = state.data.last_complete_year - LENGTH + 1;
    slider.value = STARTS[index];
    slider.setAttribute('aria-valuetext', name(STARTS[index]));
  });
  // Once the three offered baselines have been seen, the reader can drag it anywhere.
  slider.addEventListener('input', () => {
    const theme = readTheme();
    const state = built(theme);
    if (!state) return;
    const start = Number(slider.value);
    const model = modelFor(state.data, start, theme, state.range);
    draw(model, theme);
    slider.setAttribute('aria-valuetext', name(start));
    steps.say(`Baseline ${name(start)}: ${state.values.last} reads ${signed(model.layers[0].values.at(-1))}. Still ${state.values.slope} a decade.`);
  });
  return () => {
    steps.enable(Boolean(source.data()));
    steps.redraw();
  };
}

/* ---------- 6. Warming is measured along a straight line ---------- */

function trendFigure(root, source) {
  const figure = root.querySelector('#fig-trend');

  const built = (theme) => {
    const data = source.data();
    if (!data) return null;
    const first = data.first_year;
    const last = data.last_complete_year;
    const years = yearsFrom(first, last);
    const values = globalYearly(data, 'raw', BASELINE);
    const yearly = { name: 'Yearly values', color: theme.series.raw };
    const [lowest, highest] = extent([values]);
    const base = {
      xs: years,
      labels: years.map(String),
      domain: [first, last],
      range: [lowest - 0.15, highest + 0.15],
    };
    const unfitted = {
      ...base,
      label: `Line chart of global temperature from unadjusted observations, year by year from ${first} to ${last}.`,
      layers: [{ id: 'all', color: theme.series.raw, kind: 'annual', values }],
      rows: [{ ...yearly, values }],
      keys: [yearly],
    };
    const fitted = (start, end) => {
      const inSpan = (year) => year >= start && year <= end;
      const chosen = values.map((value, i) => (inSpan(years[i]) ? value : null));
      const fit = linearTrend(years, chosen);
      const line = years.map((year) => (inSpan(year) ? fit.at(year) : null));
      // The ± is on the slope, so the lines it allows pivot about the middle of the span and fan out towards its ends.
      const middle = (fit.firstYear + fit.lastYear) / 2;
      const reach = (year) => ((fit.interval ?? 0) / 10) * Math.abs(year - middle);
      return {
        fit,
        model: {
          ...base,
          label: `The same chart with the best-fitting straight line through ${start} to ${end}, rising ${formatNumber(fit.perDecade, 2)} degrees a decade.`,
          // Shade the years the line is fitted to, unless that is all of them.
          spans: start > first || end < last ? [{ from: start, to: end }] : [],
          bands: [{
            color: theme.ink,
            opacity: 0.16,
            low: line.map((value, i) => (value === null ? null : value - reach(years[i]))),
            high: line.map((value, i) => (value === null ? null : value + reach(years[i]))),
          }],
          layers: [
            { id: 'all', color: theme.series.raw, kind: 'annual', values, faded: true },
            { id: 'chosen', color: theme.series.raw, kind: 'annual', values: chosen },
            { id: 'fit', color: theme.ink, kind: 'annual', values: line },
          ],
          rows: [{ ...yearly, values }, { name: 'Straight line', color: theme.ink, values: line, mark: false }],
          keys: [yearly, { name: 'Straight line', color: theme.ink }],
        },
      };
    };
    const whole = fitted(first, last);
    const short = fitted(1998, 2012);
    const recent = fitted(1980, last);
    const slope = ({ fit }, sign = false) => `${formatNumber(fit.perDecade, 2, { sign })} ${PLUS_MINUS} ${formatNumber(fit.interval, 2)}${DEGREES}`;
    return {
      models: [unfitted, whole.model, short.model, recent.model],
      how: ['cut', 'fade', 'fade', 'fade'],
      values: {
        first: String(first),
        span: `${first}${EN_DASH}${last}`,
        'whole-slope': slope(whole),
        'whole-rise': signed(riseAlong(whole.fit)),
        'short-slope': slope(short, true),
        'recent-slope': slope(recent),
        'recent-rise': signed(riseAlong(recent.fit)),
        'short-years': String(2012 - 1998 + 1),
        'recent-years': String(last - 1980 + 1),
      },
    };
  };

  const { steps } = chartFigure(figure, source, built);
  return () => {
    steps.enable(Boolean(source.data()));
    steps.redraw();
  };
}

/* ---------- 7. Finding and removing a jump at one station ---------- */

function adjustmentFigure(root) {
  const figure = root.querySelector('#fig-adjustment');
  const FIRST = 1950;
  const LAST = 2020;
  const PER_DECADE = 0.2;
  const MOVED = 1982;
  const JUMP = -0.8;
  const index = MOVED - FIRST;

  // The same station moved the same year, with its readings jumping one way or the other.
  const moved = (jump) => {
    const { years, neighbours, station: reported } = movedStation(FIRST, LAST, PER_DECADE, MOVED, jump);
    const measured = jumpAt(difference(reported, neighbours), index);
    return { years, neighbours, reported, measured, corrected: removeJump(reported, index, measured) };
  };
  const down = moved(JUMP);
  const up = moved(-JUMP);
  const { years, neighbours } = down;
  const zero = years.map(() => 0);
  const slope = (values) => plain(linearTrend(years, values).perDecade, 2);
  // One axis for the readings and for the differences, so that taking the neighbours away is seen to happen.
  const axis = (lists) => extent(lists).map((value, i) => value + (i ? 0.2 : -0.2));
  const range = axis([neighbours, down.reported, difference(down.reported, neighbours)]);
  const otherRange = axis([neighbours, up.reported, up.corrected]);

  const { steps } = chartFigure(figure, null, (theme) => {
    const reportedKey = { name: 'As reported', color: theme.series.raw };
    const correctedKey = { name: 'Corrected', color: theme.series.adjusted };
    const neighboursKey = { name: 'Neighbours', color: theme.secondary, style: 'thin' };
    const model = ({ station, others, ghost, corrected, marker, label, axisRange = range }) => {
      const layers = [{ id: 'neighbours', color: theme.secondary, kind: 'annual', values: others, thin: true }];
      const rows = [];
      if (ghost) {
        layers.push({ id: 'reported', color: theme.series.raw, kind: 'annual', values: ghost, thin: true });
        rows.push({ ...reportedKey, values: ghost });
      }
      const key = corrected ? correctedKey : reportedKey;
      layers.push({ id: 'station', color: key.color, kind: 'annual', values: station });
      rows.unshift({ ...key, values: station });
      rows.push({ ...neighboursKey, values: others });
      return {
        xs: years,
        labels: years.map(String),
        domain: [FIRST, LAST],
        range: axisRange,
        label,
        layers,
        rows,
        events: marker ? [{ at: MOVED - 0.5, label: `Moved in ${MOVED}` }] : [],
        keys: [...(ghost || !corrected ? [reportedKey] : []), ...(corrected ? [correctedKey] : []), neighboursKey],
      };
    };
    const minus = (values) => difference(values, neighbours);
    return {
      models: [
        model({
          station: down.reported, others: neighbours,
          label: 'Line chart of an invented station beside the average of its neighbours. The station runs above them in the early years.',
        }),
        model({
          station: minus(down.reported), others: zero, marker: true,
          label: 'The station minus its neighbours: a nearly flat line with a step down in 1982.',
        }),
        model({
          station: minus(down.corrected), others: zero, ghost: minus(down.reported), corrected: true, marker: true,
          label: 'The same line after the years before 1982 are shifted down to meet the later ones. It is flat.',
        }),
        model({
          station: down.corrected, others: neighbours, ghost: down.reported, corrected: true, marker: true,
          label: 'The corrected station beside its neighbours. The two now run together.',
        }),
        model({
          station: up.corrected, others: neighbours, ghost: up.reported, corrected: true, marker: true, axisRange: otherRange,
          label: 'A station whose readings jumped up instead. As reported it starts below its neighbours; corrected, it runs with them.',
        }),
      ],
      how: ['cut', 'tween', 'tween', 'tween', 'fade'],
      values: {
        reported: slope(down.reported),
        neighbours: slope(neighbours),
        step: plain(Math.abs(down.measured), 2),
        moved: String(MOVED),
        corrected: slope(down.corrected),
        'up-reported': slope(up.reported),
        'up-corrected': slope(up.corrected),
      },
    };
  });
  return steps.redraw;
}

/* ---------- 8. At sea, the way of measuring changed more than once ---------- */

function oceanFigure(root, source) {
  const figure = root.querySelector('#fig-ocean');
  const play = figure.querySelector('[data-role="own"]');
  const sliders = { bucket: figure.querySelector('#bias-bucket'), intake: figure.querySelector('#bias-intake') };
  const outputs = { bucket: figure.querySelector('#bias-bucket-value'), intake: figure.querySelector('#bias-intake-value') };
  const ocean = inventedOcean();
  const { years, truth, shares, recent } = ocean;
  const FIRST = years[0];
  const LAST = years[years.length - 1];
  const labels = years.map(String);
  const measured = measuredByFleet(ocean);
  const corrected = correctedFleet(ocean, measured);
  const upTo = (values, year) => values.map((value, i) => (years[i] <= year ? value : null));
  const since = recent - FIRST;
  const fitFrom = (values, from = 0) => linearTrend(years.slice(from), values.slice(from));
  const rise = (values, from = 0) => fitFrom(values, from).slope * (LAST - years[from]);
  const axis = (lists) => extent(lists).map((value, i) => value + (i ? 0.15 : -0.15));
  const range = axis([truth, measured]);
  // Wide enough for anything the reader's own biases can do, so the axis holds still while they drag.
  const widest = axis([truth, measuredByFleet(ocean, { bucket: -0.6, intake: 0, buoy: 0 }), measuredByFleet(ocean, { bucket: 0, intake: 0.4, buoy: 0 })]);

  const fleetHolder = figure.querySelector('[data-role="fleet"]');
  const fleetLegend = element('div', { className: 'legend' });
  fleetHolder.before(fleetLegend);
  const fleetChart = createChart(fleetHolder, { label: '', shape: { ratio: 0.2, least: 120, most: 150 } });
  const METHODS = [
    { id: 'bucket', name: 'Buckets' },
    { id: 'intake', name: 'Engine intakes', style: 'long' },
    { id: 'buoy', name: 'Buoys', style: 'dot' },
  ];
  // The years each step is about, shaded on the chart of the fleet.
  const ERAS = [null, [FIRST, 1938], [1939, 1979], [1980, LAST], null, null, null];

  const modelWith = (theme, mine, more = {}) => ({
    xs: years,
    labels,
    domain: [FIRST, LAST],
    range,
    layers: [
      { id: 'measured', color: theme.series.raw, kind: 'annual', values: mine },
      { id: 'truth', color: theme.ink, kind: 'annual', values: truth, thin: true },
    ],
    rows: [
      { name: 'True sea temperature', color: theme.ink, values: truth },
      { name: 'As measured', color: theme.series.raw, values: mine },
    ],
    keys: [{ name: 'True sea temperature', color: theme.ink, style: 'thin' }, { name: 'As measured by the fleet', color: theme.series.raw }],
    ...more,
  });

  const { steps, draw, after } = chartFigure(figure, null, (theme) => {
    const truthKey = { name: 'True sea temperature', color: theme.ink, style: 'thin' };
    const correctedKey = { name: 'Corrected', color: theme.series.adjusted };
    const whole = fitFrom(measured);
    const late = fitFrom(measured, since);
    const line = (fit, from) => years.map((year) => (year >= from ? fit.at(year) : null));
    return {
      models: [
        {
          ...modelWith(theme, years.map(() => null)),
          label: 'Line chart of the true temperature of an invented ocean, rising steadily from 1900 to 2020.',
          rows: [{ name: 'True sea temperature', color: theme.ink, values: truth }],
          keys: [truthKey],
        },
        modelWith(theme, upTo(measured, 1938), {
          label: 'The same chart with the fleet’s measurements up to 1938, which run below the true line by a steady amount.',
        }),
        modelWith(theme, upTo(measured, recent - 1), {
          events: [{ at: 1940, label: 'Fleet changes' }],
          label: 'The measurements continue to 1979. Around 1940 they jump from below the true line to above it.',
        }),
        modelWith(theme, measured, {
          events: [{ at: recent, label: 'Buoys arrive' }],
          label: 'The measurements continue to 2020. After 1980 they drift back down towards the true line.',
        }),
        modelWith(theme, measured, {
          spans: [{ from: recent, to: LAST, label: `Since ${recent}` }],
          layers: [
            { id: 'fit-whole', color: theme.series.raw, kind: 'trend', values: line(whole, FIRST) },
            { id: 'fit-late', color: theme.series.raw, kind: 'trend', values: line(late, recent) },
            { id: 'measured', color: theme.series.raw, kind: 'annual', values: measured },
            { id: 'truth', color: theme.ink, kind: 'annual', values: truth, thin: true },
          ],
          label: 'The measured line with two fitted trends: one over the whole record, steeper than the truth, and one since 1980, shallower than the truth.',
        }),
        {
          ...modelWith(theme, measured),
          layers: [
            { id: 'measured', color: theme.series.raw, kind: 'annual', values: measured, thin: true },
            { id: 'corrected', color: theme.series.adjusted, kind: 'annual', values: corrected },
            { id: 'truth', color: theme.ink, kind: 'annual', values: truth, thin: true },
          ],
          rows: [
            { name: 'True sea temperature', color: theme.ink, values: truth },
            { name: 'As measured', color: theme.series.raw, values: measured },
            { name: 'Corrected', color: theme.series.adjusted, values: corrected },
          ],
          keys: [truthKey, { name: 'As measured by the fleet', color: theme.series.raw, style: 'thin' }, correctedKey],
          label: 'The corrected measurements lie on the true line for the whole record.',
        },
        modelWith(theme, measured, { range: widest, label: 'The true line and the measurements, with the size of each bias set by the reader.' }),
      ],
      how: ['cut', 'fade', 'fade', 'fade', 'fade', 'fade', 'fade'],
      values: {
        'true-slope': plain(ocean.perDecade, 2),
        'true-rise': signed(rise(truth)),
        first: String(FIRST),
        last: String(LAST),
        'bucket-bias': plain(Math.abs(FLEET_BIASES.bucket)),
        'intake-bias': plain(FLEET_BIASES.intake),
        'war-jump': plain((measured[1942 - FIRST] - truth[1942 - FIRST]) - (measured[1938 - FIRST] - truth[1938 - FIRST])),
        'measured-rise': signed(rise(measured)),
        recent: String(recent),
        'measured-recent': signed(rise(measured, since)),
        'true-recent': signed(rise(truth, since)),
      },
    };
  }, play);

  const biasWords = (value, cold) => (value === 0 ? 'true' : `${formatNumber(Math.abs(value), 2)}${DEGREES} ${cold ? 'cold' : 'warm'}`);
  // The bucket's slider gives the size of its bias; the bias itself is cold, so negative.
  const own = () => ({ bucket: -Number(sliders.bucket.value), intake: Number(sliders.intake.value), buoy: 0 });
  const showOwn = (theme, tell) => {
    const biases = own();
    outputs.bucket.textContent = biasWords(biases.bucket, true);
    outputs.intake.textContent = biasWords(biases.intake, false);
    const mine = measuredByFleet(ocean, biases);
    draw(modelWith(theme, mine, { range: widest, label: 'The true line and the measurements, with the size of each bias set by the reader.' }), theme);
    if (!tell) return;
    steps.say(biases.bucket === 0 && biases.intake === 0
      ? 'With no bias in either method the fleet measures the truth, however its mix changes.'
      : `With these biases the measured line rises ${signed(rise(mine))} over the whole record against a true ${signed(rise(truth))}, `
        + `and ${signed(rise(mine, since))} since ${recent} against a true ${signed(rise(truth, since))}.`);
  };
  for (const slider of Object.values(sliders)) slider.addEventListener('input', () => showOwn(readTheme(), true));

  let shownStep = -1;
  after((index, built, theme) => {
    const era = ERAS[index];
    showKeys(fleetLegend, METHODS.map((method) => ({ name: method.name, color: theme.ink, style: method.style })));
    fleetChart.update({
      label: 'Line chart of the share of each year’s readings taken with buckets, engine intakes and buoys in the invented fleet.',
      xs: years,
      labels,
      domain: [FIRST, LAST],
      range: [0, 100],
      zeroBased: true,
      spans: era ? [{ from: era[0], to: era[1] }] : [],
      layers: METHODS.map((method) => ({
        id: method.id, color: theme.ink, kind: 'annual', dash: method.style, values: shares.map((share) => share[method.id] * 100),
      })),
      rows: METHODS.map((method) => ({ name: method.name, color: theme.ink, dash: method.style, values: shares.map((share) => share[method.id] * 100) })),
      format: (value) => `${Math.round(value)}%`,
      tickFormat: (tick) => `${tick}%`,
    }, theme);
    const last = built.models.length - 1;
    if (index === last) {
      // Arriving at the last step starts from the sizes the lesson used; a redraw keeps the reader's own.
      if (shownStep !== last) {
        sliders.bucket.value = -FLEET_BIASES.bucket;
        sliders.intake.value = FLEET_BIASES.intake;
      }
      showOwn(theme, false);
    }
    shownStep = index;
  });

  // What the real corrections do to the real ocean, once the data is here.
  const real = root.querySelector('[data-role="ocean-real"]');
  const showReal = () => {
    const data = source.data();
    real.hidden = !data;
    if (!data) return;
    const span = yearsFrom(data.first_year, data.last_complete_year);
    const effect = (from) => {
      const at = from - data.first_year;
      const [adjusted, raw] = ['adjusted', 'raw'].map((id) => {
        const fit = linearTrend(span.slice(at), globalYearly(data, id, BASELINE, 'ocean').slice(at));
        return fit.slope * (span[span.length - 1] - from);
      });
      return adjusted - raw;
    };
    const whole = effect(data.first_year);
    const late = effect(recent);
    const pattern = whole < 0 && late > 0
      ? 'The real record has the same shape: the corrections take warming away over the long run and add some over recent decades.'
      : 'In the real record the corrections also differ between the long run and recent decades.';
    real.replaceChildren(
      `${pattern} Over ${data.first_year}${EN_DASH}${data.last_complete_year} the Met Office’s corrections change the trend of the global ocean by ${signed(whole)}; `
      + `from ${recent} they change it by ${signed(late)}. `,
      element('a', { href: './?region=ocean', textContent: 'See the ocean record' }),
      ' ',
      element('a', { href: './?lsurf=ocean#lab-adjustments', textContent: 'See the effect for every start year in the Lab' }),
    );
  };

  return () => {
    steps.redraw();
    showReal();
  };
}

/* ---------- All the corrections, added up ---------- */

function resultFigure(root, source) {
  const figure = root.querySelector('#fig-result');
  const stage = figure.querySelector('.stage');
  const message = figure.querySelector('.plot-message');
  const legend = figure.querySelector('.legend');
  const caption = figure.querySelector('[data-role="result"]');
  const table = figure.querySelector('[data-role="result-table"]');
  const rounding = figure.querySelector('[data-role="result-rounding"]');
  const mount = element('div', { className: 'plot' });
  stage.append(mount);
  const chart = createChart(mount, { label: '', shape: SHAPE });
  const RECENT = 1980;

  return () => {
    const theme = readTheme();
    const data = source.data();
    for (const node of [stage, legend, caption, table]) node.hidden = !data;
    message.hidden = Boolean(data);
    if (!data) {
      message.textContent = source.failed() ? 'The temperature data didn’t load. Reload the page to try again.' : 'Loading temperature data…';
      return;
    }
    const first = data.first_year;
    const last = data.last_complete_year;
    const years = yearsFrom(first, last);
    const lines = [
      { id: 'adjusted', name: 'Adjusted', color: theme.series.adjusted },
      { id: 'raw', name: 'Unadjusted', color: theme.series.raw },
    ].map((line) => ({ ...line, values: globalYearly(data, line.id, BASELINE) }));
    chart.update({
      label: `Line chart of global temperature from ${first} to ${last}, from unadjusted and from adjusted observations. The two lines run close together.`,
      xs: years,
      labels: years.map(String),
      domain: [first, last],
      layers: lines.map((line) => ({ id: line.id, color: line.color, kind: 'annual', values: line.values })),
      rows: [...lines].reverse(),
      endLabels: lines.map((line) => ({ id: line.id, text: line.name })),
    }, theme);
    showKeys(legend, [...lines].reverse());

    // The same measure as the numbers beside the first chart of the data: the change along the fitted trend.
    const change = (region, id, from) => {
      const at = from - first;
      const fit = linearTrend(years.slice(at), globalYearly(data, id, BASELINE, region).slice(at));
      return fit.slope * (last - from);
    };
    const surfaces = [['Land', 'global'], ['Ocean', 'ocean'], ['Land and ocean', 'combined']];
    rounding.hidden = !surfaces.some(([, region]) => roundsApart(change(region, 'raw', first), change(region, 'adjusted', first)));
    const cell = (textContent) => element('td', { textContent });
    const head = [`Change along the trend`, `Unadjusted, ${first}${EN_DASH}${last}`, `Adjusted, ${first}${EN_DASH}${last}`, 'Adjusted minus unadjusted', `Adjusted minus unadjusted, ${RECENT}${EN_DASH}${last}`];
    table.replaceChildren(element('table', {}, [
      element('thead', {}, [element('tr', {}, head.map((textContent) => element('th', { scope: 'col', textContent })))]),
      element('tbody', {}, surfaces.map(([name, region]) => {
        const raw = change(region, 'raw', first);
        const adjusted = change(region, 'adjusted', first);
        return element('tr', {}, [
          element('th', { scope: 'row', textContent: name }),
          cell(signed(raw)), cell(signed(adjusted)), cell(signed(adjusted - raw)),
          cell(signed(change(region, 'adjusted', RECENT) - change(region, 'raw', RECENT))),
        ]);
      })),
    ]));

    const raw = change('combined', 'raw', first);
    const adjusted = change('combined', 'adjusted', first);
    const gap = adjusted - raw;
    const size = formatNumber(Math.abs(gap), 2);
    let verdict;
    if (Number(size) === 0) verdict = 'the adjustments make no difference to the trend';
    else if (gap > 0) verdict = `the adjustments add ${size}${DEGREES}`;
    else verdict = `the adjustments take ${size}${DEGREES} off`;
    caption.textContent = `Real data. Along the fitted trend since ${first} the unadjusted global record warms ${plain(raw, 2)} and the adjusted one ${plain(adjusted, 2)}: `
      + `${verdict}. The warming is there before any correction is made; the corrections change its size by about ${Math.round((100 * Math.abs(gap)) / Math.abs(adjusted))}%.`;
  };
}

/**
 * Build every figure inside `root`. `source` hands over the site's data once
 * it has loaded: { data(), failed() }. Call render() again when the data
 * arrives or the theme changes.
 */
export function createExplainer(root, source) {
  whenDone = source.onDone || whenDone;
  const figures = [
    anomalyFigure(root),
    sampleFigure(root),
    stationsFigure(root),
    boxesFigure(root),
    areaPicture(root),
    baselineFigure(root, source),
    trendFigure(root, source),
    adjustmentFigure(root),
    oceanFigure(root, source),
    resultFigure(root, source),
  ];
  const render = () => {
    for (const draw of figures) draw();
  };
  render();
  return { render };
}
