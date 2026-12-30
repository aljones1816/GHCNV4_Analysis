// The methods page: the theme switch, and a few figures quoted from the data
// files so that the text does not go stale when the data is refreshed.

function setUpTheme() {
  const button = document.getElementById('theme-toggle');
  if (!button) return;
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => {
    const chosen = document.documentElement.dataset.theme;
    return chosen ? chosen === 'dark' : media.matches;
  };
  const label = () => {
    button.textContent = isDark() ? 'Light' : 'Dark';
    button.setAttribute('aria-label', isDark() ? 'Switch to light colours' : 'Switch to dark colours');
  };
  button.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem('theme', next);
    } catch (error) {
      // Private browsing can refuse storage; the choice still holds for this visit.
    }
    label();
  });
  media.addEventListener('change', label);
  label();
}

function fill(values) {
  for (const [name, text] of Object.entries(values)) {
    for (const node of document.querySelectorAll(`[data-value="${name}"]`)) node.textContent = text;
  }
}

async function quote() {
  const read = (name) => fetch(`data/${name}.json`).then((response) => (response.ok ? response.json() : null)).catch(() => null);
  const [record, withheld] = await Promise.all([read('temperature'), read('withheld')]);
  if (record) {
    const updated = new Date(`${record.updated}T00:00:00Z`).toLocaleDateString('en-US', {
      day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
    });
    const check = record.validation?.ocean?.all_boxes;
    fill({
      updated: `The data was last updated on ${updated}.`,
      release: record.ghcn_version ? `This build uses GHCN release ${record.ghcn_version.replace(/^ghcnm\./, '')} and ${record.hadsst_version}.` : '',
      ...(check ? { 'icoads-rms': check.rms.toFixed(2), 'icoads-correlation': check.correlation.toFixed(3) } : {}),
    });
  }
  const count = withheld?.everywhere?.stations;
  if (count) fill({ 'loo-count': count.toLocaleString('en-US') });
}

setUpTheme();
quote();
