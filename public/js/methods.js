// Methods and sources: prose from the copy registry, and three tables filled from the model's own
// validation file, so the page cannot quote a check the current build did not run.

import { applyCopy, format, loadContent, onCopyChange, refresh, review, setData, text } from './content.js';
import { load } from './data.js';
import { $, fillTable } from './parts.js';

function tables(validation) {
  fillTable($('checks-table'), text('method-model.checks.caption'),
    ['check', 'result', 'detail'].map((id) => text(`method-model.checks.col.${id}`)),
    validation.checks.map((check) => [check.name,
      text(check.passed ? 'method-model.checks.passed' : 'method-model.checks.failed'),
      check.detail.replaceAll('deg C', '\u00b0C').replaceAll('km2', 'km\u00b2')]));

  fillTable($('steps-table'), text('method-model.steps.caption'),
    ['size', 'trials', 'found', 'error'].map((id) => text(`method-model.steps.col.${id}`)),
    Object.entries(validation.stepRecovery.bySize).map(([size, result]) => [
      `\u00b1${format(Number(size), 'a1')}`, String(result.trials), String(result.detected),
      format(result.meanAbsoluteErrorC, 'n2')]));

  const late = (scenario, series) => scenario.metrics.series[series].late.againstWholeDomain;
  fillTable($('scenarios-table'), text('method-model.scenarios.caption'),
    ['scenario', 'truth', 'spatial', 'stations', 'rmse'].map((id) => text(`method-model.scenarios.col.${id}`)),
    validation.scenarios.map((scenario) => [scenario.name,
      format(late(scenario, 'land.spatial').trendReferenceCPerCentury, 's2'),
      format(late(scenario, 'land.spatial').trendErrorCPerCentury, 's2'),
      format(late(scenario, 'land.stations').trendErrorCPerCentury, 's2'),
      format(late(scenario, 'land.spatial').rmseC, 'n2')]));
}

async function start() {
  await loadContent('site', 'methods');
  applyCopy();
  if (location.hash.length > 1) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  const [manifest, validation] = await Promise.all([load('worldManifest'), load('worldValidation')]);
  setData('manifest', manifest);
  refresh();
  tables(validation);
  onCopyChange(() => tables(validation));
  window.SimpleTemp = { review, refresh, modelVersion: manifest.modelVersion, configHash: manifest.configHash };
  document.documentElement.dataset.ready = 'true';
}

start().catch((error) => {
  console.error(error);
  const note = document.createElement('p');
  note.className = 'load-error';
  note.setAttribute('role', 'alert');
  note.textContent = 'The page could not load its text or data. Reload to try again.';
  document.getElementById('methods').prepend(note);
});
