// A moving picture in a review, when the person asks for reduced motion (#2219; designs/intent.md, “Reduced motion stops
// every animation”): its first frame, with a Play button under it. The renderer marks the pictures that move (data-moves).

import { h } from './dom.mjs';
import { drawTimed } from './md-slow.mjs';

const reduced = matchMedia('(prefers-reduced-motion: reduce)');

/** The longest side of the frame that’s drawn, in px: a picture can be 8,192, and a canvas of that is 130 MB. */
const LONGEST = 2000;

/** Holds each moving picture in root still, unless the person has motion on. Before it’s painted, so none moves first. @param {Element} root */
export function holdStill(root) {
  if (!reduced.matches) return;
  for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (root.querySelectorAll('img.md-img[data-moves]'))) if (!img.closest('.md-still')) hold(img);
}

// The setting can change while the page is open.
reduced.addEventListener('change', () => {
  holdStill(document.documentElement);
  if (reduced.matches) return;
  for (const still of document.querySelectorAll('.md-still')) {
    const img = /** @type {HTMLImageElement} */ (still.querySelector('img'));
    img.hidden = false;
    still.replaceWith(img);
  }
});

/** What a moving picture is called: by its alt text, or by its file. @param {HTMLImageElement} img */
export const nameOf = (img) => img.alt || (img.dataset.name ?? '');

/** Names a still, and its button by what it does to it. @param {Element} still @param {string} name */
export function nameStill(still, name) {
  const button = /** @type {HTMLButtonElement} */ (still.querySelector('button'));
  still.querySelector('canvas')?.setAttribute('aria-label', name);
  button.setAttribute('aria-label', `${button.textContent} ${name}`);
}

/** @param {HTMLImageElement} img */
function hold(img) {
  // Its own size, not the one it’s drawn at now: the column can be wider later.
  const [width, height] = ['width', 'height'].map((side) => Number(img.getAttribute(side)));
  const scale = Math.min(1, LONGEST / Math.max(width, height, 1));
  const still = /** @type {HTMLCanvasElement} */ (
    h('canvas', { role: 'img', width: String(Math.round(width * scale)), height: String(Math.round(height * scale)), 'data-svg': img.dataset.svg ?? null })
  );
  still.style.width = `${width}px`;
  // Found again by its file once the block is drawn anew, though its words change (block-focus.mjs).
  const button = h('button.btn.sm', { type: 'button', 'data-part': `still:${img.dataset.name}` }, 'Play');
  const box = h('span.md-still', { 'data-copy': img.dataset.copy ?? '' });
  const play = (/** @type {boolean} */ on) => {
    img.hidden = !on;
    still.hidden = on;
    button.textContent = on ? 'Stop' : 'Play';
    nameStill(box, nameOf(img));
  };
  button.onclick = (e) => {
    e.preventDefault(); // in a link, it isn’t a press on the link
    play(Boolean(img.hidden));
  };
  // A canvas draws a moving picture’s first frame, whichever it’s at (HTML, “Images”).
  const draw = () => {
    const ctx = still.getContext('2d');
    if (ctx) drawTimed(img, ctx, () => ctx.drawImage(img, 0, 0, still.width, still.height));
  };
  // Hidden, a lazy picture never loads.
  img.loading = 'eager';
  if (img.complete && img.naturalWidth) draw();
  else img.addEventListener('load', draw, { once: true });
  img.replaceWith(box);
  box.append(still, img, button);
  play(false);
}
