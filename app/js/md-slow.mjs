// A picture that takes too long to draw holds the page once (designs/review-media-cases.md, “SVG and AVIF”). Some SVGs
// take seconds to draw, so each is noted in this browser’s storage before it can be drawn, and the note is removed once
// it reached the screen in time. A note still there when a page would draw it
// again puts in its place what’s said of a picture that can’t be drawn, its download link and Draw it anyway.
//
// The notes this page keeps are in md-slow-notes.mjs, and the timing in md-slow-time.mjs.

import { h } from './dom.mjs';
import { downloadOf, said } from './md-images.mjs';
import { anyway, begun, mine, note, noted, settled, took } from './md-slow-notes.mjs';
import { listen, watch, watched } from './md-slow-time.mjs';

/** @param {HTMLImageElement} img */
const isSvg = (img) => img.dataset.svg !== undefined || /\.svg$/i.test(new URL(img.src, location.href).pathname);
/** @param {HTMLImageElement} img */
const fileOf = (img) => img.dataset.name ?? decodeURIComponent(new URL(img.src, location.href).pathname.split('/').pop() ?? '');

/** Guards each picture in rendered Markdown, before root is painted. @param {Element} root @param {(at: Element) => void} redo */
export function guardPictures(root, redo) {
  for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (root.querySelectorAll('img.md-img'))) guardPicture(img, redo);
}

/** A block’s pictures guarded as Markdown’s are, before it’s painted, such as an image block’s. @template {Element} T @param {T} box @returns {T} */
export function guarded(box) {
  for (const img of box.querySelectorAll('img')) guardPicture(img);
  return box;
}

/**
 * Before it’s painted, and with a parent: says so of an SVG another page noted and didn’t time, and holds one this page
 * hasn’t timed out of sight until it’s loaded, in view and noted. redo draws a picture put back as it was first drawn.
 * @param {HTMLImageElement} img @param {(at: Element) => void} [redo]
 */
export function guardPicture(img, redo = () => {}) {
  if (watched.has(img) || !isSvg(img)) return;
  listen(img);
  const url = img.getAttribute('src') ?? '';
  if (settled.has(url)) return;
  const state = mine.has(url) || anyway.has(url) ? null : noted(url);
  if (state === 'held') sayTooLong(img, url, redo);
  else watch(img, url, state === 'suspect');
}

/**
 * Draws a picture to a canvas, as a moving one held still is, noted first and timed. The read back makes a browser
 * that would draw it later draw it now. @param {HTMLImageElement} img @param {CanvasRenderingContext2D} ctx @param {() => void} draw
 */
export function drawTimed(img, ctx, draw) {
  const url = img.getAttribute('src') ?? '';
  if (!isSvg(img)) return draw();
  if (!anyway.has(url)) {
    note(url);
    mine.add(url);
    begun.set(url, performance.now());
  }
  const from = performance.now();
  draw();
  try {
    ctx.getImageData(0, 0, 1, 1);
  } catch {
    // A picture some browsers won’t let a page read: its draw is timed without it.
  }
  took(url, performance.now() - from);
}

/** Puts what’s said of it in its place, as of a picture that can’t be drawn. @param {HTMLImageElement} img @param {string} url @param {(at: Element) => void} redo */
function sayTooLong(img, url, redo) {
  const name = img.alt || fileOf(img);
  const words = said(`${img.alt ? `“${img.alt}”` : 'This picture'} takes too long to draw.`);
  const draw = h('button.btn.sm', { type: 'button', 'aria-label': `Draw it anyway ${name}` }, 'Draw it anyway');
  const extra = [document.createTextNode(' '), downloadOf(url, fileOf(img)), document.createTextNode(' '), draw];
  const link = img.closest('a');
  img.replaceWith(words);
  // A link can’t hold another, nor a button.
  if (link) link.after(...extra);
  else words.lastElementChild?.append(...extra);
  draw.onclick = (e) => {
    e.preventDefault();
    anyway.add(url);
    for (const part of extra) part.remove();
    words.replaceWith(img);
    watch(img, url);
    const at = /** @type {Element} */ (img.parentElement);
    redo(at);
    // The button is gone: the next key goes on from what it drew, the still’s Play, or the picture once it’s shown.
    const play = img.closest('.md-still')?.querySelector('button');
    const w = watched.get(img);
    if (play) play.focus({ preventScroll: true });
    else if (w) w.focus = true;
  };
}
