// Pieces of interface the views share: what counts as a phone, sliders that
// can be moved a step at a time, the sheet a phone's settings open in, the
// full-screen view of a chart, and sections that fold under their headings.

/** A screen too narrow for the settings and the charts to sit side by side. */
export const phone = window.matchMedia('(max-width: 40rem)');

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

/**
 * Give every slider marked data-nudge a button at each end that moves it one
 * step, and keeps moving it while held. A thumb covers several years of a
 * slider on a phone; the buttons reach the years between.
 */
export function nudgeRanges(root = document) {
  for (const input of root.querySelectorAll('input[type="range"][data-nudge]')) {
    if (input.parentElement.classList.contains('range')) continue;
    const unit = input.dataset.nudge || 'step';
    const holder = element('div', { className: 'range' });
    input.replaceWith(holder);

    const button = (direction, text, label) => {
      const node = element('button', { type: 'button', className: 'range-nudge', textContent: text });
      node.setAttribute('aria-label', label);
      let timer = null;
      const step = () => {
        const before = input.value;
        if (direction > 0) input.stepUp();
        else input.stepDown();
        if (input.value !== before) input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const stop = () => {
        clearTimeout(timer);
        clearInterval(timer);
        timer = null;
      };
      node.addEventListener('pointerdown', (event) => {
        if (event.button > 0 || input.disabled) return;
        step();
        stop();
        timer = setTimeout(() => {
          timer = setInterval(step, 70);
        }, 420);
      });
      for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) node.addEventListener(type, stop);
      // A click with no pointer behind it came from the keyboard.
      node.addEventListener('click', (event) => {
        if (event.detail === 0 && !input.disabled) step();
      });
      node.addEventListener('contextmenu', (event) => event.preventDefault());
      return node;
    };

    holder.append(
      button(-1, '\u2212', unit === 'year' ? 'One year earlier' : 'One step down'),
      input,
      button(1, '+', unit === 'year' ? 'One year later' : 'One step up'),
    );
  }
}

/**
 * A sheet that rises from the bottom edge and borrows a piece of the page
 * while it is open: the piece keeps its listeners and its state, and goes
 * back where it was when the sheet closes.
 */
export function createSheet({ id, title }) {
  const heading = element('h2', { id: `${id}-title`, textContent: title });
  const done = element('button', { type: 'button', className: 'quiet-button', textContent: 'Done' });
  const body = element('div', { className: 'sheet-body' });
  const dialog = element('dialog', { id, className: 'sheet' }, [
    element('div', { className: 'sheet-head' }, [heading, done]),
    body,
  ]);
  dialog.setAttribute('aria-labelledby', heading.id);
  document.body.append(dialog);

  let borrowed = null;
  let place = null;
  let opener = null;

  done.addEventListener('click', () => dialog.close());
  // A touch on the dimmed page behind the sheet lands on the dialog itself.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (borrowed) place.replaceWith(borrowed);
    borrowed = null;
    place = null;
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  });
  // The sheet is the phone's way to the settings; on a wider screen they are on the page.
  phone.addEventListener('change', () => {
    if (!phone.matches && dialog.open) dialog.close();
  });

  return {
    open(node, from = null) {
      if (dialog.open || typeof dialog.showModal !== 'function') return false;
      borrowed = node;
      place = document.createComment('in the sheet');
      node.before(place);
      body.append(node);
      opener = from;
      body.scrollTop = 0;
      dialog.showModal();
      done.focus({ preventScroll: true });
      return true;
    },
    close() {
      if (dialog.open) dialog.close();
    },
  };
}

/**
 * Give one picture the whole screen. On a phone held upright the picture is
 * turned on its side, so that time runs along the long edge; turning the
 * phone turns it back. `draw(mount)` builds the picture in `mount` once it
 * has its size and returns nothing. `legend` is a list of nodes for a row of
 * keys under the title; `scale` is one node that sits beside the title, and
 * `foot` a list of nodes for a line under the picture. A picture with a
 * fixed shape passes `aspect`, its width over its height.
 */
export function openExpanded({ title, subtitle = '', legend = [], scale = null, foot = [], aspect = null, plotClass = 'plot', draw }) {
  if (typeof HTMLDialogElement === 'undefined') return;
  const close = element('button', { type: 'button', className: 'quiet-button', textContent: 'Close' });
  const mount = element('div', { className: plotClass });
  const holder = element('div', { className: 'expanded-plot' }, [mount]);
  const frame = element('div', { className: 'expanded-frame' }, [
    element('div', { className: 'expanded-head' }, [
      element('div', {}, [
        element('p', { className: 'expanded-title', textContent: title }),
        element('p', { className: 'expanded-sub', textContent: subtitle }),
      ]),
      ...(scale ? [element('div', { className: 'expanded-scale' }, [scale])] : []),
      close,
    ]),
    ...(legend.length ? [element('div', { className: 'legend' }, legend)] : []),
    holder,
    ...(foot.length ? [element('div', { className: 'expanded-note' }, foot)] : []),
  ]);
  const dialog = element('dialog', { className: 'expanded' }, [frame]);
  dialog.setAttribute('aria-label', `${title}, full screen`);
  document.body.append(dialog);

  const upright = window.matchMedia('(orientation: portrait) and (max-width: 40rem)');
  const turn = () => {
    if (upright.matches) frame.dataset.turned = '';
    else delete frame.dataset.turned;
  };
  // A picture with a shape of its own is as large as fits, and centred.
  const fit = () => {
    if (!aspect) return;
    const width = Math.floor(Math.min(holder.clientWidth, holder.clientHeight * aspect));
    Object.assign(mount.style, {
      inset: 'auto',
      top: `${Math.max(0, Math.floor((holder.clientHeight - width / aspect) / 2))}px`,
      left: `${Math.floor((holder.clientWidth - width) / 2)}px`,
      width: `${width}px`,
      height: `${Math.floor(width / aspect)}px`,
    });
  };
  const sized = new ResizeObserver(fit);

  const opener = document.activeElement;
  close.addEventListener('click', () => dialog.close());
  upright.addEventListener('change', turn);
  dialog.addEventListener('close', () => {
    upright.removeEventListener('change', turn);
    sized.disconnect();
    dialog.remove();
    if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  });

  turn();
  dialog.showModal();
  fit();
  sized.observe(holder);
  draw(mount);
  close.focus({ preventScroll: true });
}

/**
 * Let a bar fixed to the bottom edge of a phone step aside while the reader
 * scrolls on down the page, and come back the moment they scroll up, reach
 * either end of the page, or move focus into it. The bar stays in the
 * document throughout; only where it is drawn changes.
 */
export function tuckOnScroll(bar) {
  let last = Math.max(0, window.scrollY);
  let run = 0;   // how far the page has moved without changing direction
  const set = (away) => bar.classList.toggle('is-away', away);
  window.addEventListener('scroll', () => {
    const y = Math.max(0, window.scrollY);
    const delta = y - last;
    last = y;
    if (!phone.matches) {
      set(false);
      return;
    }
    if (Math.sign(delta) !== Math.sign(run)) run = 0;
    run += delta;
    const nearEnd = y + window.innerHeight > document.documentElement.scrollHeight - 72;
    if (y < 96 || nearEnd || run < -8) set(false);
    else if (run > 56) set(true);
  }, { passive: true });
  phone.addEventListener('change', () => set(false));
}

/**
 * Sections written as <details class="fold"> are plain open sections where
 * there is room, and fold under their headings on a phone, where a long page
 * of them would bury whichever one the reader came for.
 */
export function setUpFolds(root = document) {
  const folds = [...root.querySelectorAll('details.fold')];
  const settle = () => {
    for (const fold of folds) {
      const summary = fold.querySelector(':scope > summary');
      fold.open = !phone.matches;
      // Where a fold is always open its heading is only a heading.
      if (phone.matches) summary.removeAttribute('tabindex');
      else summary.setAttribute('tabindex', '-1');
    }
  };
  for (const fold of folds) {
    fold.querySelector(':scope > summary').addEventListener('click', (event) => {
      if (!phone.matches) event.preventDefault();
    });
  }
  phone.addEventListener('change', settle);
  settle();
}

/** Open whatever folds stand between the reader and `target`. */
export function reveal(target) {
  for (let fold = target && target.closest('details'); fold; fold = fold.parentElement && fold.parentElement.closest('details')) {
    fold.open = true;
  }
}
