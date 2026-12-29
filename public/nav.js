// A list of a long page's sections that follows the reader down it: beside
// the text where there is room, and folded into a bar at the top of a narrow
// screen. It shows where the reader is, jumps to any section, and keeps the
// address pointing at the section on show, so a copied link opens there.
//
// Sections are the elements inside `root` that carry data-nav="Short name";
// one nested inside another becomes a sub-entry.

function element(tag, properties = {}, children = []) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

export function createChapters(nav, root, { label, home }) {
  const sections = [...root.querySelectorAll('[data-nav]')];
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

  const current = element('span', { className: 'chapters-current' });
  const summary = element('summary', {}, [element('span', { className: 'chapters-label', textContent: label }), current]);
  const details = element('details', {}, [summary, list]);
  nav.replaceChildren(details);

  // Beside the text the list is always open; in the bar it opens on request.
  const wide = window.matchMedia('(min-width: 70rem)');
  const settle = () => {
    details.open = wide.matches;
  };
  wide.addEventListener('change', settle);
  settle();
  list.addEventListener('click', (event) => {
    if (event.target.closest('a') && !wide.matches) details.open = false;
  });

  let shown = null;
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
    for (const [section, link] of links) {
      if (section === found) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
    current.textContent = found ? found.dataset.nav : 'Start';
    const hash = `#${found ? found.id : home}`;
    if (window.location.hash !== hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${hash}`);
    }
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
  };
}
