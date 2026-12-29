// A list of a long page's sections that follows the reader down it: beside
// the text where there is room, and folded into a bar at the top of a narrow
// screen. It shows where the reader is and how far through, jumps to any
// section, and keeps the address pointing at the section on show, so a
// copied link opens there.
//
// Sections are the elements inside `root` that carry data-nav="Short name";
// one nested inside another becomes a sub-entry. The sections with nothing
// nested in them are the steps the page is read in: each is counted in the
// bar, and each ends with the way to the one before and the one after.

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

export function createChapters(nav, root, { label, noun, home, onChange = () => {} }) {
  const sections = [...root.querySelectorAll('[data-nav]')];
  const steps = sections.filter((section) => !section.querySelector('[data-nav]'));
  const links = new Map();
  const list = element('ol');
  const sublists = new Map();

  for (const section of sections) {
    const link = element('a', { href: `#${section.id}`, textContent: section.dataset.nav });
    const item = element('li', {}, [link]);
    links.set(section, link);
    const parent = section.parentElement.closest('[data-nav]');
    if (parent && sublists.has(parent)) {
      sublists.get(parent).append(item);
    } else {
      item.className = 'is-part';
      const sublist = element('ol');
      item.append(sublist);
      sublists.set(section, sublist);
      list.append(item);
    }
  }

  const count = element('span', { className: 'chapters-count' });
  const current = element('span', { className: 'chapters-current' });
  const summary = element('summary', {}, [count, current]);
  const details = element('details', {}, [summary, list]);
  const marks = steps.map(() => element('span'));
  const progress = element('div', { className: 'chapters-progress' }, marks);
  progress.setAttribute('aria-hidden', 'true');
  nav.replaceChildren(details, progress);

  // The way on from the end of each step, and the way back.
  steps.forEach((section, i) => {
    const before = steps[i - 1];
    const after = steps[i + 1];
    if (!before && !after) return;
    // Plain links, not another landmark: the list of chapters is the one way in that needs a name.
    const pager = element('div', { className: 'pager' });
    if (before) {
      pager.append(element('a', { className: 'pager-back', href: `#${before.id}` }, [
        element('small', { textContent: `Previous ${noun.toLowerCase()}` }),
        element('span', { textContent: before.dataset.nav }),
      ]));
    }
    if (after) {
      pager.append(element('a', { className: 'pager-next', href: `#${after.id}` }, [
        element('small', { textContent: `Next ${noun.toLowerCase()}` }),
        element('span', { textContent: after.dataset.nav }),
      ]));
    }
    section.append(pager);
  });

  // Beside the text the list is always open; in the bar it opens over the page on request.
  const wide = window.matchMedia('(min-width: 70rem)');
  const settle = () => {
    details.open = wide.matches;
  };
  wide.addEventListener('change', settle);
  settle();
  const shut = () => {
    if (!wide.matches) details.open = false;
  };
  list.addEventListener('click', (event) => {
    if (event.target.closest('a')) shut();
  });
  document.addEventListener('pointerdown', (event) => {
    if (details.open && !nav.contains(event.target)) shut();
  }, { passive: true });
  nav.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || wide.matches || !details.open) return;
    shut();
    summary.focus();
  });
  details.addEventListener('toggle', () => {
    if (!details.open || wide.matches) return;
    const here = list.querySelector('[aria-current="true"]');
    if (here) here.scrollIntoView({ block: 'nearest' });
  });

  let shown = null;
  let done = new Set();
  const paint = () => {
    const at = steps.indexOf(shown);
    for (const [section, link] of links) {
      if (section === shown) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
      link.classList.toggle('is-done', done.has(section.id));
    }
    marks.forEach((mark, i) => {
      mark.className = i === at ? 'is-current' : done.has(steps[i].id) ? 'is-done' : '';
    });
    count.textContent = at === -1 ? '' : `${at + 1} of ${steps.length}`;
    count.hidden = at === -1;
    current.textContent = shown ? shown.dataset.nav : label;
  };

  const mark = () => {
    if (root.hidden) return;
    // The section on show is the last one whose top has passed a line a little way down the screen.
    const line = Math.min(160, window.innerHeight * 0.3);
    let found = null;
    for (const section of sections) {
      if (section.getBoundingClientRect().top <= line) found = section;
    }
    // At the very end of the page the last section may be too short to reach the line.
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) found = sections[sections.length - 1];
    if (found === shown) return;
    shown = found;
    paint();
    const hash = `#${found ? found.id : home}`;
    if (window.location.hash !== hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    }
    onChange(found);
  };

  let waiting = false;
  window.addEventListener('scroll', () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      mark();
    });
  }, { passive: true });

  return {
    /** Call when the page is shown or its layout changes. */
    refresh() {
      shown = undefined;
      mark();
    },
    /** Tick the steps the reader has finished, by section id. */
    setDone(ids) {
      done = new Set(ids);
      paint();
    },
  };
}
