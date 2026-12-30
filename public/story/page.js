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

const read = (name) => fetch(`data/${name}.json`).then((response) => (response.ok ? response.json() : null)).catch(() => null);

async function quote() {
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

/* ---------- Simple World: the validation tables, from the model's own files ---------- */

const WORLDS = ['canonical', 'flat', 'cooling', 'regional', 'sparse', 'breaks', 'rough'];
const RECORDS = [
  ['naive_absolute', 'Land: average of every thermometer'],
  ['naive_anomaly', 'Land: average of every anomaly'],
  ['land_raw', 'Land: boxes, weighted by area'],
  ['land_homogenized', 'Land: … with station shifts removed'],
  ['land_filled', 'Land: … and gaps estimated'],
  ['ocean_raw', 'Sea: boxes, as measured'],
  ['ocean_corrected', 'Sea: … with instrument offsets removed'],
  ['planet_raw', 'Planet: land and sea, nothing corrected'],
  ['planet_filled', 'Planet: land and sea, every step'],
];
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
// A value that rounds to nothing is written without a sign.
const degrees = (value, sign = false) => {
  const text = value.toFixed(2);
  return `${Number(text) === 0 ? '0.00' : `${sign && value > 0 ? '+' : ''}${text.replace('-', '−')}`} °C`;
};

function rows(body, lines) {
  body.replaceChildren(...lines.map(([name, ...cells]) => {
    const row = document.createElement('tr');
    const head = Object.assign(document.createElement('th'), { scope: 'row', textContent: name });
    row.append(head, ...cells.map((textContent) => Object.assign(document.createElement('td'), { textContent })));
    return row;
  }));
}

async function simpleWorld() {
  const [world, checks] = await Promise.all([read('simpleworld'), read('simpleworld-validation')]);
  if (world) {
    fill({
      'sw-seed': String(world.seed),
      'sw-fingerprint': world.fingerprint,
      'sw-station-count': String(world.station_count),
    });
  }
  if (world) {
    // The first thermometer south of the equator, and the reconstruction re-run without its faults
    // and without any change of instrument.
    const lone = world.story.lone_station;
    const move = lone.events.find((event) => event.kind === 'relocation');
    const run = (name) => lone.runs[name].planet_filled;
    fill({
      'sw-lone-station': world.stations.name[lone.station],
      'sw-lone-first': String(lone.first_year),
      'sw-lone-until': String(lone.alone_until),
      'sw-lone-share': `${Math.round(lone.share_percent.land[lone.first_year - 1])}%`,
      'sw-lone-move-year': move ? String(move.year) : '',
      'sw-lone-move-shift': move ? `${Math.abs(move.shift_c).toFixed(1)} °C` : '',
      'sw-early-published': degrees(run('published').early_error, true),
      'sw-early-fixed': degrees(run('station_faults_removed').early_error, true),
      'sw-early-instruments': degrees(run('no_instrument_changes').early_error, true),
      'sw-miss-published': degrees(run('published').rmse),
      'sw-miss-fixed': degrees(run('station_faults_removed').rmse),
      'sw-miss-instruments': degrees(run('no_instrument_changes').rmse),
    });
  }
  if (!world || !checks || checks.model_version !== world.model_version) return;
  const runs = checks.seeds.length;
  fill({ 'sw-runs': NUMBER_WORDS[runs] || String(runs) });
  // A record that had no value in some runs says how many runs its numbers rest on.
  const named = (name, score) => (score.runs < runs ? `${name} (${score.runs} of ${runs} runs)` : name);
  rows(document.getElementById('sw-validation-rows'), WORLDS.filter((id) => checks.scenarios[id]?.planet_filled).map((id) => {
    const score = checks.scenarios[id].planet_filled;
    return [
      named(checks.titles[id], score), degrees(score.rmse_mean), degrees(score.rmse_max),
      degrees(score.trend_error_mean, true), degrees(score.trend_error_worst, true),
    ];
  }));
  rows(document.getElementById('sw-ladder-rows'), RECORDS.filter(([id]) => checks.scenarios.canonical[id]?.common_rmse_mean != null && world.scores[id]?.common).map(([id, name]) => {
    const score = checks.scenarios.canonical[id];
    return [named(name, score), degrees(world.scores[id].common.rmse), degrees(score.common_rmse_mean), degrees(score.common_rmse_max)];
  }));
}

setUpTheme();
quote();
simpleWorld();
