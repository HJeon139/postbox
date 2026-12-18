// A picture that takes too long to draw holds the page once (designs/review-media-cases.md, “SVG and AVIF”). Some SVGs
// take seconds to draw, so each is noted in this browser’s storage before it can be drawn, and the note is removed once
// it reached the screen in time. A note still there when a page would draw it
// again puts in its place what’s said of a picture that can’t be drawn, its download link and Draw it anyway.
//
// “Reached the screen”: Chromium draws pictures off the page’s own thread, so its frames go on while the screen waits,
// and only Element Timing says when the picture was on it. Where there’s no Element Timing (WebKit, Firefox), the
// page’s own thread draws, and the frame after the one that drew it says when.

import { h } from './dom.mjs';
import { downloadOf, said } from './md-images.mjs';

/**
 * From shown to on the screen, longer than this held the page, and the next page says so instead of drawing it. A
 * picture the review takes draws in well under it; one that holds a page takes seconds. Not a setting: it’s what
 * “holds the page” means here.
 */
export const TOO_LONG_MS = 2000;

const KEY = 'pb-drawing:';
const TIMED = PerformanceObserver.supportedEntryTypes?.includes('element') ?? false;

// Storage can be full, refused or missing: then no note is kept, and pictures are drawn as before.
/** @param {string} url */
function noted(url) {
  try {
    return localStorage.getItem(KEY + url) !== null;
  } catch {
    return false;
  }
}
/** @param {string} url */
function note(url) {
  try {
    localStorage.setItem(KEY + url, new Date().toISOString());
  } catch {
    // Not kept: it’s drawn as before.
  }
}
/** @param {string} url */
function unnote(url) {
  try {
    localStorage.removeItem(KEY + url);
  } catch {
    // Storage refused: there was no note.
  }
}

/** Addresses this page noted and hasn’t timed yet. @type {Set<string>} */
const mine = new Set();
/** Of those, when each was first loaded and in view, so its drawing may have begun. @type {Map<string, number>} */
const begun = new Map();
/** Addresses timed in this page, or drawn anyway here: drawn again as they are. @type {Set<string>} */
const settled = new Set();
/** Addresses the person drew anyway in this page: their note is another page’s, and stays if they’re slow again. @type {Set<string>} */
const anyway = new Set();

/** @typedef {{ url: string, shownAt?: number, entry?: { loadTime: number, renderTime: number }, timing?: boolean }} Watch */
/** @type {WeakMap<HTMLImageElement, Watch>} */
const watched = new WeakMap();

/** @param {HTMLImageElement} img */
const isSvg = (img) => img.dataset.svg !== undefined || /\.svg$/i.test(new URL(img.src, location.href).pathname);
/** @param {HTMLImageElement} img */
const loaded = (img) => img.complete && img.naturalWidth > 0;
/** @param {HTMLImageElement} img */
const fileOf = (img) => img.dataset.name ?? decodeURIComponent(new URL(img.src, location.href).pathname.split('/').pop() ?? '');

/**
 * Before root is painted: says so of each SVG noted by a page that didn’t time it, and holds each one not seen in this
 * page out of sight until it’s in view and noted. redo draws a picture put back again as enhanceMarkdown would.
 * @param {Element} root @param {(at: Element) => void} redo
 */
export function guardPictures(root, redo) {
  for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (root.querySelectorAll('img.md-img'))) {
    if (!img.isConnected || watched.has(img) || !isSvg(img)) continue;
    const url = img.getAttribute('src') ?? '';
    if (settled.has(url)) continue;
    if (!mine.has(url) && !anyway.has(url) && noted(url)) sayTooLong(img, url, redo);
    else watch(img, url, !mine.has(url) && !anyway.has(url));
  }
}

/** @param {HTMLImageElement} img @param {string} url @param {boolean} hold  out of sight until noted */
function watch(img, url, hold) {
  watched.set(img, { url });
  img.setAttribute('elementtiming', 'pb-picture');
  if (hold) img.dataset.held = '';
  img.addEventListener('load', () => check(img), { once: true });
  inView.observe(img);
}

// Noted the moment it enters the view, then shown: the note is in storage before any frame can draw it.
const inView = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const img = /** @type {HTMLImageElement} */ (e.target);
    const w = watched.get(img);
    if (!w || !e.isIntersecting) continue;
    inView.unobserve(img);
    // Timed already, as a still’s first frame: shown as it is.
    if (settled.has(w.url)) {
      watched.delete(img);
      delete img.dataset.held;
      continue;
    }
    if (img.dataset.held !== undefined) {
      note(w.url);
      mine.add(w.url);
      delete img.dataset.held;
      w.shownAt = performance.now();
    } else w.shownAt = e.time;
    check(img);
  }
});

/** Times a picture once it’s loaded and in view. @param {HTMLImageElement} img */
function check(img) {
  const w = watched.get(img);
  if (!w || w.shownAt === undefined || !loaded(img)) return;
  if (mine.has(w.url) && !begun.has(w.url)) begun.set(w.url, performance.now());
  if (!TIMED) {
    if (!w.timing) byFrames(img, w);
    return;
  }
  const { entry, shownAt } = w;
  // An entry from before it was in view is of a paint that drew nothing on the screen.
  if (entry && entry.renderTime >= shownAt) timed(img, w, entry.renderTime - Math.max(shownAt, entry.loadTime));
}

if (TIMED)
  new PerformanceObserver((list) => {
    for (const e of /** @type {any[]} */ (list.getEntries())) {
      const w = e.element instanceof HTMLImageElement ? watched.get(e.element) : undefined;
      if (!w) continue;
      // 0 for a picture from another origin that doesn’t allow it: this is after its paint.
      w.entry = { loadTime: e.loadTime, renderTime: e.renderTime || performance.now() };
      check(e.element);
    }
  }).observe({ type: 'element' });

let hides = 0;
addEventListener('visibilitychange', () => hides++);

/** The two frames around the one that draws it; again if the page was hidden between them. @param {HTMLImageElement} img @param {Watch} w */
function byFrames(img, w) {
  w.timing = true;
  const at = hides;
  requestAnimationFrame((from) =>
    requestAnimationFrame((to) => {
      if (at !== hides || document.hidden) byFrames(img, w);
      else timed(img, w, to - from);
    }),
  );
}

/** @param {HTMLImageElement} img @param {Watch} w @param {number} ms */
function timed(img, w, ms) {
  watched.delete(img);
  img.dataset.drawn = '';
  took(w.url, ms);
}

/** What a picture took to reach the screen decides its note. @param {string} url @param {number} ms */
function took(url, ms) {
  settled.add(url);
  const ours = mine.delete(url);
  begun.delete(url);
  if (ms < TOO_LONG_MS) unnote(url);
  else if (ours) note(url);
}

/**
 * Draws a picture to a canvas, as a moving one held still is, noted first and timed. The read back makes a browser
 * that would draw it later draw it now. @param {HTMLImageElement} img @param {CanvasRenderingContext2D} ctx @param {() => void} draw
 */
export function drawTimed(img, ctx, draw) {
  const url = img.getAttribute('src') ?? '';
  if (!isSvg(img) || settled.has(url)) return draw();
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
    watch(img, url, false);
    const at = /** @type {Element} */ (img.parentElement);
    redo(at);
    // The button is gone: the next key goes on from what it drew.
    const focus = /** @type {HTMLElement} */ (img.closest('.md-still')?.querySelector('button') ?? img);
    if (focus === img) img.tabIndex = -1;
    focus.focus({ preventScroll: true });
  };
}

// The page leaves: a picture not yet loaded and in view for TOO_LONG_MS held nothing yet, as a page left at once does.
// A page held on its own thread (WebKit) can’t run this, so its note stays; Chromium runs it while it waits on a
// drawing, and one waited on that long keeps its note.
addEventListener('pagehide', () => {
  const now = performance.now();
  for (const url of mine) if (now - (begun.get(url) ?? now) < TOO_LONG_MS) unnote(url);
});
// Back from the back-forward cache, what it was drawing is noted again.
addEventListener('pageshow', (e) => {
  if (e.persisted) for (const url of mine) note(url);
});
