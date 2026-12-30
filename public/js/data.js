// One place that knows where each data file lives. Every file is fetched at most once, and only when asked for.

const FILES = {
  worldStory: '/data/world/story.json',
  worldExplorer: '/data/world/explorer.json',
  worldValidation: '/data/world/validation.json',
  worldManifest: '/data/world/manifest.json',
  earth: '/data/temperature.json',
  earthStory: '/data/earth-story.json',
  earthLand: '/data/land.json',
  earthLab: '/data/lab.json',
  earthGridCombined: '/data/grid-combined.json',
  earthGridLand: '/data/grid.json',
  earthGridOcean: '/data/grid-ocean.json',
};

const cache = new Map();

/** The parsed JSON of a named file. A failed download is not cached, so asking again retries it. */
export function load(name) {
  if (!(name in FILES)) throw new Error(`Unknown data file "${name}"`);
  if (!cache.has(name)) {
    const request = fetch(FILES[name]).then((response) => {
      if (!response.ok) throw new Error(`Could not load ${FILES[name]}: ${response.status}`);
      return response.json();
    });
    request.catch(() => cache.delete(name));
    cache.set(name, request);
  }
  return cache.get(name);
}

/** Run `task` the first time `element` comes near the viewport, so data below the fold is not fetched at load. */
export function whenNear(element, task, margin = '600px') {
  if (!('IntersectionObserver' in window)) {
    task();
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) {
      observer.disconnect();
      task();
    }
  }, { rootMargin: margin });
  observer.observe(element);
}

/** Show a plain message in place of a figure whose data could not be loaded. */
export function failed(figure, message) {
  const note = document.createElement('p');
  note.className = 'load-error';
  note.setAttribute('role', 'alert');
  note.textContent = message;
  figure.querySelector('.plate, .inset-figure')?.replaceChildren(note);
}
