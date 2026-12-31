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
//             shows the state of the beat being read. Beats are as tall as their text: the page is
//             never made longer to give a state room. Scrolling back restores earlier states.
//   inline    Everywhere else (phones, tablets, short windows) nothing is pinned and the page scrolls
//             naturally. The beats are gathered into a few groups, one for each event of the scene,
//             and each group has one compact figure placed between the sentences that set it up and
//             the ones that draw the consequence. A group's figure shows only the parts of the full
//             figure that the event needs (its "crop"), plays the event once when it is first seen,
//             and can be replayed. The last group holds the working figure with its controls.
//
// All the text is always on the page: a scene never hides a sentence, so nothing shifts as it plays
// and nothing waits on the reader.
//
// Who decides what the figure shows (the rule this file enforces):
//
//   1. The beat decides. Each beat has an authored state. Anchored, arriving at a beat shows it;
//      inline, a group's figure plays through the states of its beats, in order, once.
//   2. The reader may use any control at any time. A choice made on a beat holds for as long as the
//      reader stays on that beat; nothing timed and nothing scrolled past changes it.
//   3. The last beat of a scene is open: choices made there are remembered, and are restored whenever
//      the reader comes back to it.
//   4. An animation that plays by itself plays once, the first time its figure is seen, and never
//      again by scrolling. A replay control starts it again.
//
// With reduced motion every change is immediate and nothing plays by itself.

import { render } from './content.js';
import { redrawAll, register, unregister } from './draw.js';

const WIDE = 1001;          // px: below this the page is one column and scenes are inline
const SQUEEZE = 0.18;       // share of its height a drawing may give up so its figure fits a short window
const READING_LINE = 0.56;  // share of the window's height: a beat is current once its first line rises to here
const LATEST_LINE = 0.78;   // the lowest the line may sit, so a scene's last state shows before its figure leaves
const HYSTERESIS = 40;      // px a beat must fall back below the line before the beat above it returns
const IN_VIEW = 0.85;       // share of an anchored figure that must be on screen before its state changes
const TRAIL_LINE = 0.82;    // inline: a sentence under a figure changes it once it rises to here
const STEP_PAUSE = 1150;    // ms an inline figure holds one state before it plays the next
const FIRST_PAUSE = 450;    // ms between an inline figure coming into view and its first change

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

/** Run `task` once, the first time most of `element` is in view. Returns a function that stops waiting. */
export function onFirstView(element, task, threshold = 0.55) {
  if (!('IntersectionObserver' in window)) return () => {};
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      task();
    }
  }, { threshold });
  observer.observe(element);
  return () => observer.disconnect();
}

/**
 * Run a task once, when the reader has scrolled far enough that the element's lower edge has risen to
 * `fraction` of the window's height: the element has been seen whole and is still mostly on screen.
 */
export function onScrolledPast(element, task, fraction = 0.8) {
  whenScrolled(element, task, (box) => box.bottom <= window.innerHeight * fraction);
}

/**
 * Run a task once, when the element's upper edge has risen to `inset` pixels from the top of the window:
 * it has been read on the way up and, if it fits the window at all, is still whole on screen.
 */
export function onReachedTop(element, task, inset = 84) {
  whenScrolled(element, task, (box) => box.top <= inset);
}

function whenScrolled(element, task, reached) {
  let waiting = false;
  const check = () => {
    waiting = false;
    const box = element.getBoundingClientRect();
    if (box.height === 0 || !reached(box)) return;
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
    /** Called before a reader's choice is recorded: a layout uses it to end anything still playing. */
    settle: () => {},
    state: () => ({ ...authored[stage], ...(stage === open ? saved : {}), ...held }),
    go(next) {
      if (next === stage) return false;
      stage = next;
      held = {};
      return true;
    },
    choose(patch) {
      this.settle();
      Object.assign(stage === open ? saved : held, patch);
    },
  };
}

const scenes = [];

function layoutAll() {
  for (const each of scenes) each.layout();
}

/** How much of an element's height is inside the window, from 0 to 1. */
function shareInView(element) {
  const box = element.getBoundingClientRect();
  if (box.height === 0) return 0;
  return Math.max(0, Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0)) / box.height;
}

/**
 * Set up a scene.
 *
 * root      the .scene element
 * authored  one state object per beat, in order
 * build     (figure, { control, live }) -> render(animate, previousState): wires one copy of the figure and
 *           returns the function that draws control.state(). A copy that is not live has no controls.
 * groups    how the beats are gathered when the scene is inline: one entry per figure, in order,
 *           { last, slot, auto, place, crop, fresh }
 *             last   index of the group's last beat (it starts after the group before it)
 *             slot   the beat whose frame holds the figure (default: last)
 *             place  'frame' puts the figure after that beat's sentence, 'end' after all of that beat
 *             auto   the last beat whose state plays by itself when the figure is first seen (default:
 *                    last). Beats after it are sentences under the figure: each changes it once, when
 *                    it is scrolled up to.
 *             crop   the parts of the full figure this event does without, as a list of names that
 *                    the stylesheet hides (no-map, no-bars, no-metric, …)
 *             fresh  start at the group's own first state, not at the state the figure before it ended on
 *           The group that ends on the scene's last beat holds the working figure. Without `groups`
 *           every beat is its own group.
 */
export function scene(root, authored, build, groups) {
  const beats = [...root.querySelectorAll('.beat')];
  const stageBox = root.querySelector('.scene-stage');
  const figure = stageBox.querySelector('figure');
  if (beats.length !== authored.length) {
    throw new Error(`Scene ${root.dataset.scene}: ${beats.length} beats but ${authored.length} states`);
  }
  const plan = groups ?? beats.map((_, index) => ({ last: index }));
  if (plan.at(-1).last !== beats.length - 1) throw new Error(`Scene ${root.dataset.scene}: the groups do not reach the last beat`);
  const blank = figure.cloneNode(true);       // the figure as written, before anything is wired to it
  const saved = {};                           // the reader's choices on the open beat
  const live = { element: figure, control: controller(authored, saved) };
  live.render = build(figure, { control: live.control, live: true });
  live.draw = register(() => live.render(false));
  let copies = [];
  let runs = [];                              // inline: one per group, what its figure has played so far
  let mode = null;
  let now = 0;                                // anchored: the beat whose state the figure shows
  let late = false;                           // anchored: a change is waiting for the figure to arrive
  let pending = null;                         // anchored: timer while the figure plays what went by as it arrived

  const same = (a, b) => JSON.stringify(authored[a]) === JSON.stringify(authored[b]);

  const show = (instance, stage, animate) => {
    const before = instance.control.state();
    if (!instance.control.go(stage) && animate) return;
    instance.render(animate, before);
  };

  const clear = () => {
    clearTimeout(pending);
    pending = null;
    late = false;
    for (const run of runs) run.end();
    runs = [];
    for (const copy of copies) {
      unregister(copy.draw);
      copy.element.remove();
    }
    copies = [];
    live.control.settle = () => {};
    figure.removeAttribute('data-crop');
    stageBox.append(figure);
    for (const canvas of figure.querySelectorAll('canvas')) delete canvas.dataset.trim;
    stageBox.style.removeProperty('top');
    root.querySelector('.scene-beats').style.removeProperty('padding-bottom');
    for (const beat of beats) beat.classList.remove('current', 'group-start', 'holds-figure');
  };

  // ---- anchored: the figure beside the text

  const stickyTop = () => parseFloat(getComputedStyle(stageBox).top) || 0;

  /** The height in the window at which a beat becomes the current one. */
  const readingLine = () => {
    const height = window.innerHeight;
    const box = root.getBoundingClientRect();
    const lastTop = beats.at(-1).getBoundingClientRect().top - box.top;
    // Where the last beat's first line is at the moment the figure stops being held and leaves with
    // the scene. The line sits below that, so the last state is on show before the figure moves.
    const leaving = stickyTop() + stageBox.offsetHeight - box.height + lastTop;
    return Math.min(height * LATEST_LINE, Math.max(height * READING_LINE, leaving + height * 0.12));
  };

  const mark = () => beats.forEach((beat, index) => beat.classList.toggle('current', index === now));

  const followAnchored = () => {
    if (pending !== null) return;
    const line = readingLine();
    let reached = 0;
    beats.forEach((beat, index) => { if (beat.getBoundingClientRect().top <= line) reached = index; });
    // Forward as soon as the next beat's first line reaches the line; back only once the current
    // beat has dropped clear of it, so a small movement of the page never flickers between two states.
    let next = now;
    if (reached > now) next = reached;
    else if (reached < now && beats[now].getBoundingClientRect().top > line + HYSTERESIS) next = reached;
    if (next === now) {
      late = false;
      return;
    }
    const seen = shareInView(stageBox);
    // A figure still arriving from below the window waits: its change plays when the reader can see it.
    if (seen > 0 && seen < IN_VIEW && stageBox.getBoundingClientRect().bottom > window.innerHeight) {
      late = true;
      return;
    }
    // Text that went by while the figure was arriving is not skipped: the figure plays each of those
    // states in turn, briefly, and the marker beside the text moves with it.
    if (late && next > now + 1 && seen > 0 && !reducedMotion()) {
      now += 1;
      mark();
      show(live, now, true);
      pending = setTimeout(() => {
        pending = null;
        if (mode === 'anchored') followAnchored();
      }, STEP_PAUSE);
      return;
    }
    late = false;
    now = next;
    mark();
    show(live, now, seen > 0);
  };

  const anchored = () => {
    clear();
    mode = 'anchored';
    root.dataset.mode = mode;
    // If the text beside a tall figure is short, its last beat would reach the reading line only after
    // the figure had begun to leave. A little room under the text, never a screenful, prevents that.
    const column = root.querySelector('.scene-beats');
    const lastTop = beats.at(-1).getBoundingClientRect().top - root.getBoundingClientRect().top;
    const needed = stickyTop() + stageBox.offsetHeight + lastTop - window.innerHeight * (LATEST_LINE - 0.12);
    const tail = Math.ceil(needed - column.offsetHeight);
    if (tail > 0) column.style.paddingBottom = `${Math.min(tail, 160)}px`;
    const line = readingLine();
    now = 0;
    beats.forEach((beat, index) => { if (beat.getBoundingClientRect().top <= line) now = index; });
    mark();
    live.control.go(now);
    live.render(false, null);
  };

  const fits = () => figure.getBoundingClientRect().height <= window.innerHeight - stickyTop() - 6;

  // ---- inline: a figure for each event, in the flow of the text

  const replayButton = (run) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'replay-btn';
    button.hidden = true;
    render(button, 'story.replay');
    button.addEventListener('click', () => run.replay());
    return button;
  };

  const inline = () => {
    clear();
    mode = 'inline';
    root.dataset.mode = mode;
    let first = 0;
    for (const group of plan) {
      const { last, slot = last, auto = last, place = 'frame', crop = '', fresh = false } = group;
      const isLive = last === beats.length - 1;
      let instance = live;
      if (!isLive) {
        const element = blank.cloneNode(true);
        // A copy is an illustration of one event: it keeps the picture and its labels, and drops the
        // controls, the data table and the names the review tool and scripts use to find the original.
        element.querySelectorAll('[data-live-only]').forEach((part) => part.remove());
        element.querySelectorAll('[id]').forEach((part) => part.removeAttribute('id'));
        element.removeAttribute('data-target');
        element.classList.add('frame-copy');
        instance = { element, control: controller(authored, {}) };
        instance.render = build(element, { control: instance.control, live: false });
        instance.draw = register(() => instance.render(false));
        copies.push(instance);
      }
      const { element, control } = instance;
      element.dataset.crop = crop;
      if (place === 'end') beats[slot].append(element);
      else beats[slot].querySelector('.beat-frame').append(element);
      beats[first].classList.add('group-start');
      beats[slot].classList.add('holds-figure');

      // The figure opens on the state the reader last saw (where the figure before it ended), plays
      // to `auto` when it is first seen, and goes further only as the sentences under it arrive.
      const start = fresh || first === 0 ? first : first - 1;
      const run = { start, auto, last, reached: start, target: start, timer: null, stopWaiting: () => {} };
      const still = reducedMotion() || !('IntersectionObserver' in window);
      const finished = () => { if (run.button) run.button.hidden = run.reached <= run.start || reducedMotion(); };
      const step = () => {
        run.timer = null;
        if (run.reached >= run.target) {
          finished();
          return;
        }
        const next = run.reached + 1;
        const idle = same(run.reached, next);
        show(instance, next, true);
        run.reached = next;
        if (run.reached < run.target) run.timer = setTimeout(step, idle ? 0 : STEP_PAUSE);
        else finished();
      };
      run.advance = (target, pause) => {
        if (target <= run.target) return;
        run.target = target;
        if (reducedMotion()) {
          run.reached = target;
          control.go(target);
          instance.render(false, null);
        } else if (run.timer === null) run.timer = setTimeout(step, pause);
      };
      run.replay = () => {
        clearTimeout(run.timer);
        if (isLive) for (const key of Object.keys(saved)) delete saved[key];
        run.reached = run.start;
        control.go(run.start);
        instance.render(false, null);
        run.button.hidden = true;
        run.timer = setTimeout(step, FIRST_PAUSE);
      };
      run.end = () => {
        clearTimeout(run.timer);
        run.stopWaiting();
        run.button?.parentElement?.classList.remove('with-replay');
        run.button?.remove();
      };
      run.trailing = () => {
        for (let index = Math.max(run.auto, run.target) + 1; index <= run.last; index++) {
          if (beats[index].getBoundingClientRect().top > window.innerHeight * TRAIL_LINE) break;
          run.advance(index, 150);
        }
      };

      if (still) {
        run.reached = auto;
        run.target = auto;
      } else if (auto > start) {
        run.button = replayButton(run);
        const header = element.querySelector('.plate-header');
        header?.append(run.button);
        header?.classList.add('with-replay');
        // A figure taller than the window can never be mostly in view: ask for what the window can show.
        const share = Math.min(0.55, (window.innerHeight * 0.8) / Math.max(1, element.getBoundingClientRect().height));
        run.stopWaiting = onFirstView(element, () => run.advance(auto, FIRST_PAUSE), share);
      }
      control.go(run.reached);
      instance.render(false, null);
      if (isLive) {
        // A reader who uses a control while the event is still playing gets its end state at once,
        // and their choice on top of it.
        control.settle = () => {
          if (run.reached >= last && run.timer === null) return;
          clearTimeout(run.timer);
          run.timer = null;
          run.stopWaiting();
          run.reached = last;
          run.target = last;
          control.go(last);
          finished();
        };
      }
      runs.push(run);
      first = last + 1;
    }
    for (const run of runs) run.trailing();
  };

  const follow = () => {
    if (mode === 'anchored') followAnchored();
    else if (mode === 'inline') for (const run of runs) run.trailing();
  };

  /**
   * A figure a little too tall for a short window has its drawing made a little shallower, before the
   * scene gives up on holding it beside the text.
   */
  const shallower = () => {
    const canvas = figure.querySelector('canvas');
    const over = Math.ceil(figure.getBoundingClientRect().height - (window.innerHeight - stickyTop() - 6)) + 2;
    if (over > canvas.offsetHeight * SQUEEZE) return false;
    canvas.dataset.trim = over;
    live.render(false, null);
    if (fits()) return true;
    delete canvas.dataset.trim;
    return false;
  };

  const layout = () => {
    if (window.innerWidth >= WIDE) {
      anchored();
      if (fits() || shallower()) return;
    }
    inline();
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
    layoutAll();
    redrawAll();
  }, 160);
});

/** Lay every scene out again: used once the web fonts have arrived and heights are final. */
export function relayoutScenes() {
  layoutAll();
}
