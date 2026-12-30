// Scenes: a figure that changes as the reader moves through a few short beats of text.
//
// A scene is written in the page as
//
//   <div class="scene">
//     <div class="scene-beats">
//       <div class="beat"> <div class="beat-text">…</div> <div class="beat-frame"></div> <div class="beat-after">…</div> </div>
//       …
//     </div>
//     <div class="scene-stage"> <figure>…</figure> </div>
//   </div>
//
// and is shown in one of two ways, chosen by measuring the window:
//
//   anchored  On a wide window in which the figure fits, the figure stays in view beside the text and
//             shows the state of the beat at the reading line. Scrolling back restores earlier states.
//   frames    Otherwise (phones, short windows) every beat gets its own copy of the figure, fixed in
//             that beat's state and placed between the beat's text and its observation, so nothing is
//             pinned over the page. The last beat holds the working figure with its controls.
//
// All the text is always on the page: a scene never hides a sentence, so nothing shifts as it plays
// and nothing waits on the reader.
//
// Who decides what the figure shows (the rule this file enforces):
//
//   1. The beat decides. Each beat has an authored state, and arriving at a beat shows it.
//   2. The reader may use any control at any time. A choice made on a beat holds for as long as the
//      reader stays on that beat; nothing timed and nothing scrolled past changes it.
//   3. The last beat of a scene is open: choices made there are remembered, and are restored whenever
//      the reader comes back to it. Scrolling up to an earlier beat shows that beat's own state, and
//      scrolling down again returns the reader's.
//   4. An animation that plays by itself plays once, the first time its figure is seen, and never
//      again by scrolling. A replay control starts it again.
//
// With reduced motion every change is immediate and nothing plays by itself.

import { redrawAll, register, unregister } from './draw.js';

const WIDE = 1001;          // px: below this the page is one column and scenes use frames
const READING_LINE = 0.5;   // share of the window's height: the beat crossing it is the current one

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);

/** Call step(t) with t eased from 0 to 1 over `ms`. Returns a function that stops it. */
export function tween(ms, step) {
  if (reducedMotion() || ms <= 0) {
    step(1);
    return () => {};
  }
  let start = null;
  let id = 0;
  const frame = (now) => {
    start ??= now;
    const t = Math.min(1, (now - start) / ms);
    step(ease(t));
    if (t < 1) id = requestAnimationFrame(frame);
  };
  id = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(id);
}

/** Run `task` once, the first time most of `element` is in view. */
export function onFirstView(element, task, threshold = 0.55) {
  if (!('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      task();
    }
  }, { threshold });
  observer.observe(element);
}

/**
 * Run a task once, when the reader has scrolled far enough that the element's lower edge has risen to
 * `fraction` of the window's height: the element has been seen whole and is still mostly on screen.
 */
export function onScrolledPast(element, task, fraction = 0.8) {
  let waiting = false;
  const check = () => {
    waiting = false;
    const box = element.getBoundingClientRect();
    if (box.height === 0 || box.bottom > window.innerHeight * fraction) return;
    window.removeEventListener('scroll', listen);
    task();
  };
  const listen = () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(check);
  };
  window.addEventListener('scroll', listen, { passive: true });
}

/**
 * Something that plays through a range of values (years, offsets) and can be paused and replayed.
 * `show(value)` draws one value; `changed(playing)` lets the caller relabel its button.
 */
export function player({ from, to, ms, show, changed = () => {} }) {
  let stop = null;
  let value = from;
  const finish = () => { stop = null; changed(false); };
  return {
    get playing() { return stop !== null; },
    get value() { return value; },
    set(next) { value = next; show(value); },
    pause() {
      if (!stop) return;
      stop();
      finish();
    },
    play() {
      if (stop) return;
      if (value >= to) value = from;
      const begin = value;
      const span = ms * ((to - begin) / (to - from));
      changed(true);
      let last = null;
      // Linear in time: a year should last as long in 1900 as in 2000.
      const started = performance.now();
      if (reducedMotion()) {
        value = to;
        show(value);
        finish();
        return;
      }
      let id = 0;
      const frame = (now) => {
        const t = Math.min(1, (now - started) / span);
        const next = Math.round(begin + (to - begin) * t);
        if (next !== last) {
          last = next;
          value = next;
          show(value);
        }
        if (t < 1) id = requestAnimationFrame(frame);
        else finish();
      };
      id = requestAnimationFrame(frame);
      stop = () => cancelAnimationFrame(id);
    },
    toggle() {
      if (stop) this.pause();
      else this.play();
    },
  };
}

/** Holds a scene's state by the rule at the top of this file. `authored` is one state per beat. */
function controller(authored, saved) {
  const open = authored.length - 1;
  let stage = 0;
  let held = {};
  return {
    get stage() { return stage; },
    get open() { return stage === open; },
    state: () => ({ ...authored[stage], ...(stage === open ? saved : {}), ...held }),
    go(next) {
      if (next === stage) return false;
      stage = next;
      held = {};
      return true;
    },
    choose(patch) { Object.assign(stage === open ? saved : held, patch); },
  };
}

const scenes = [];

/**
 * Set up a scene.
 *
 * root      the .scene element
 * authored  one state object per beat, in order
 * build     (figure, { control, live }) -> render(animate, previousState): wires one copy of the figure and
 *           returns the function that draws control.state(). A copy that is not live has no controls.
 */
export function scene(root, authored, build) {
  const beats = [...root.querySelectorAll('.beat')];
  const stageBox = root.querySelector('.scene-stage');
  const figure = stageBox.querySelector('figure');
  if (beats.length !== authored.length) {
    throw new Error(`Scene ${root.dataset.scene}: ${beats.length} beats but ${authored.length} states`);
  }
  const blank = figure.cloneNode(true);       // the figure as written, before anything is wired to it
  const saved = {};                           // the reader's choices on the open beat
  const live = { control: controller(authored, saved) };
  live.render = build(figure, { control: live.control, live: true });
  live.draw = register(() => live.render(false));
  let copies = [];
  let mode = null;

  const show = (instance, stage, animate) => {
    const before = instance.control.state();
    if (!instance.control.go(stage) && animate) return;
    instance.render(animate, before);
  };

  const current = () => {
    const line = window.innerHeight * READING_LINE;
    let active = 0;
    beats.forEach((beat, index) => {
      if (beat.getBoundingClientRect().top <= line) active = index;
    });
    return active;
  };

  const mark = (active) => beats.forEach((beat, index) => beat.classList.toggle('current', index === active));

  const follow = () => {
    if (mode !== 'anchored') return;
    const active = current();
    if (active === live.control.stage && beats[active].classList.contains('current')) return;
    mark(active);
    show(live, active, true);
  };

  const clear = () => {
    for (const copy of copies) {
      unregister(copy.draw);
      copy.element.remove();
    }
    copies = [];
    stageBox.append(figure);
    beats.forEach((beat) => beat.classList.remove('current'));
  };

  const anchored = () => {
    clear();
    mode = 'anchored';
    root.dataset.mode = mode;
    const active = current();
    mark(active);
    show(live, active, false);
  };

  const frames = () => {
    clear();
    mode = 'frames';
    root.dataset.mode = mode;
    beats.forEach((beat, index) => {
      const slot = beat.querySelector('.beat-frame');
      if (!slot) return;
      if (index === beats.length - 1) {
        slot.append(figure);
        show(live, index, false);
        return;
      }
      const element = blank.cloneNode(true);
      // A copy is an illustration of one moment: it keeps the picture and its labels, and drops the
      // controls, the data table and the names the review tool and scripts use to find the original.
      element.querySelectorAll('[data-live-only]').forEach((part) => part.remove());
      element.querySelectorAll('[id]').forEach((part) => part.removeAttribute('id'));
      element.removeAttribute('data-target');
      element.classList.add('frame-copy');
      slot.append(element);
      const copy = { element, control: controller(authored, {}) };
      copy.render = build(element, { control: copy.control, live: false });
      copy.control.go(index);
      copy.render(false, null);
      copy.draw = register(() => copy.render(false));
      // The change this beat describes plays once, when its frame is first seen.
      if (index > 0 && !reducedMotion()) {
        onFirstView(element, () => {
          copy.control.go(index - 1);
          const before = copy.control.state();
          copy.control.go(index);
          copy.render(true, before);
        });
      }
      copies.push(copy);
    });
  };

  const fits = () => {
    const top = parseFloat(getComputedStyle(stageBox).top) || 0;
    return figure.getBoundingClientRect().height <= window.innerHeight - top - 10;
  };

  const layout = () => {
    if (window.innerWidth < WIDE) {
      if (mode !== 'frames') frames();
      return;
    }
    anchored();
    if (!fits()) frames();
  };

  scenes.push({ layout, follow });
  layout();
  return { get mode() { return mode; }, live };
}

let width = window.innerWidth;
let height = window.innerHeight;
let resizing = null;
let scrolling = false;

window.addEventListener('scroll', () => {
  if (scrolling) return;
  scrolling = true;
  requestAnimationFrame(() => {
    scrolling = false;
    for (const each of scenes) each.follow();
  });
}, { passive: true });

window.addEventListener('resize', () => {
  clearTimeout(resizing);
  resizing = setTimeout(() => {
    // A phone's address bar changes the height as the page scrolls; that is not a reason to rebuild.
    const widthChanged = window.innerWidth !== width;
    const heightChanged = Math.abs(window.innerHeight - height) > 90 && window.innerWidth >= WIDE;
    if (!widthChanged && !heightChanged) return;
    width = window.innerWidth;
    height = window.innerHeight;
    for (const each of scenes) each.layout();
    redrawAll();
  }, 160);
});

/** Lay every scene out again: used once the web fonts have arrived and heights are final. */
export function relayoutScenes() {
  for (const each of scenes) each.layout();
}
