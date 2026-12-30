// A stand-in for the site's own scripts, doing the things the review tool has to live with.

// A live value that a figure's script rewrites on a timer.
let reading = 12.4;
setInterval(() => {
  reading = Number((reading + 0.1).toFixed(1));
  for (const node of document.querySelectorAll('[data-value="reading"]')) node.textContent = `${reading.toFixed(1)} °C`;
}, 400);

// A stepper: the captions are stacked and one is current.
const steps = [...document.querySelectorAll('#stepper .steps li')];
let step = 0;
const showStep = () => steps.forEach((caption, index) => {
  caption.classList.toggle('current', index === step);
  caption.setAttribute('aria-hidden', String(index !== step));
});
document.getElementById('next-step')?.addEventListener('click', () => {
  step = (step + 1) % steps.length;
  showStep();
  for (const node of document.querySelectorAll('[data-value="step"]')) node.textContent = String(step + 1);
});
if (steps.length) showStep();

// A button of the page's own, to check that Preview leaves it working and the other modes do not press it.
let presses = 0;
document.getElementById('tick')?.addEventListener('click', () => {
  presses += 1;
  for (const node of document.querySelectorAll('[data-value="presses"]')) node.textContent = String(presses);
});

// A figure that mounts late, as the site's figures do when they come near the screen.
const slot = document.getElementById('lazy-figure');
if (slot) {
  setTimeout(() => {
    slot.innerHTML = `
      <div class="plot" data-component="grid-shift-map" data-label="Grid map">
        <svg viewBox="0 0 300 120" width="300" height="120" role="img" aria-label="A grid with stations">
          <rect x="20" y="20" width="80" height="80" fill="none" stroke="#50606c"/>
          <rect x="100" y="20" width="80" height="80" fill="none" stroke="#50606c"/>
          <circle cx="60" cy="60" r="5" fill="#1f6fd0"/><circle cx="170" cy="40" r="5" fill="#1f6fd0"/>
          <text data-id="grid-shift-axis" x="20" y="115" font-size="12" fill="#50606c">Longitude</text>
        </svg>
      </div>
      <div class="controls" data-component="grid-shift-controls" data-label="Grid shift slider">
        <label for="shift"><span data-id="grid-shift-slider-label">Shift the grid</span></label>
        <input type="range" id="shift" min="0" max="10" value="0" />
      </div>
      <figcaption data-id="grid-shift-caption">Stations stay where they are; only the grid moves. Empty boxes: <span data-value="empty">1</span>.</figcaption>`;
    slot.querySelector('#shift').addEventListener('input', (event) => {
      slot.querySelector('[data-value="empty"]').textContent = String(1 + (Number(event.target.value) % 3));
    });
  }, 500);
}
