// Small pieces of page furniture shared by the story, the Explorer and Methods.

import { render } from './content.js';

export const $ = (id) => document.getElementById(id);
export const pressed = (button, yes) => button.setAttribute('aria-pressed', String(yes));

/** A legend of line samples. Each item is {colour, dashed} with either a copy `key` or a plain `name`. */
export function lineLegend(container, items) {
  container.replaceChildren(...items.map((item) => {
    const entry = document.createElement('span');
    const symbol = document.createElement('i');
    symbol.className = item.dashed ? 'line-symbol dashed' : 'line-symbol';
    if (item.dashed) symbol.style.borderTopColor = item.colour;
    else symbol.style.background = item.colour;
    const name = document.createElement('span');
    if (item.key) render(name, item.key, item.vars);
    else name.textContent = item.name;
    entry.append(symbol, name);
    return entry;
  }));
}

/** Fill a table: a caption, one header row, and rows whose first cell is the row's heading. */
export function fillTable(element, caption, head, rows) {
  const cell = (tag, value, scope) => {
    const made = document.createElement(tag);
    made.textContent = value;
    if (scope) made.scope = scope;
    return made;
  };
  const parts = [];
  if (caption) {
    const title = document.createElement('caption');
    title.textContent = caption;
    parts.push(title);
  }
  const thead = document.createElement('thead');
  const header = document.createElement('tr');
  header.append(...head.map((value) => cell('th', value, 'col')));
  thead.append(header);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const line = document.createElement('tr');
    line.append(...row.map((value, index) => (index ? cell('td', value) : cell('th', value, 'row'))));
    tbody.append(line);
  }
  element.replaceChildren(...parts, thead, tbody);
}

/** A select filled with [value, label] pairs. */
export function fillSelect(select, options, chosen) {
  select.replaceChildren(...options.map(([value, name]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = name;
    option.selected = String(value) === String(chosen);
    return option;
  }));
}
