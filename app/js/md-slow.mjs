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

/**
 * frameAt: when the frame that draws it began here, and hidesAt the count of hides then. focus: it takes focus once
 * it’s shown. @typedef {{ url: string, inView?: boolean, frameAt?: number, hidesAt?: number,
 * entry?: { renderTime: number }, focus?: boolean }} Watch
 */
/** @type {WeakMap<HTMLImageElement, Watch>} */
const watched = new WeakMap();

/** @param {HTMLImageElement} img */
const isSvg = (img) => img.dataset.svg !== undefined || /\.svg$/i.test(new URL(img.src, location.href).pathname);
/** @param {HTMLImageElement} img */
// Not its natural size: a browser can give an SVG with only a viewBox none. One that fails is dropped (failed).
const loaded = (img) => img.complete;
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
  const url = img.getAttribute('src') ?? '';
  if (settled.has(url)) return;
  if (!mine.has(url) && !anyway.has(url) && noted(url)) sayTooLong(img, url, redo);
  else watch(img, url);
}

/**
 * Out of sight until it’s loaded and in view, even one this page is drawing already or the person drew anyway: then
 * the frame it’s timed from is the one that draws it. @param {HTMLImageElement} img @param {string} url
 */
function watch(img, url) {
  watched.set(img, { url });
  img.setAttribute('elementtiming', 'pb-picture');
  img.dataset.held = '';
  img.addEventListener('load', () => check(img), { once: true });
  img.addEventListener('error', () => failed(img), { once: true });
  inView.observe(img);
}

/**
 * One that couldn’t load wasn’t drawn, so it held nothing: what md-images.mjs says of it stands, and one it asks for
 * again is shown as it comes, untimed. @param {HTMLImageElement} img
 */
function failed(img) {
  const w = watched.get(img);
  if (!w) return;
  done(img);
  delete img.dataset.held;
  begun.delete(w.url);
  if (mine.delete(w.url)) unnote(w.url);
}

const inView = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const img = /** @type {HTMLImageElement} */ (e.target);
    const w = watched.get(img);
    if (!w) continue;
    w.inView = e.isIntersecting;
    check(img);
  }
});

/**
 * Shows a held picture once it’s loaded and in view, noted first, so the note is in storage before any frame can draw
 * it and a picture never loaded is never noted. Then times it from the start of the frame that draws it: work the page
 * did before that frame isn’t the picture’s. @param {HTMLImageElement} img
 */
function check(img) {
  const w = watched.get(img);
  if (!w?.inView || !loaded(img)) return;
  if (img.dataset.held !== undefined) {
    // Drawn anyway, its note is another page’s, and stays if it’s slow again.
    if (!anyway.has(w.url)) {
      note(w.url);
      mine.add(w.url);
    }
    delete img.dataset.held;
    if (w.focus) {
      img.tabIndex = -1;
      img.focus({ preventScroll: true });
    }
  }
  if (mine.has(w.url) && !begun.has(w.url)) begun.set(w.url, performance.now());
  if (w.hidesAt === undefined) {
    w.hidesAt = hides;
    // Now, not the frame’s own time: that’s when it was due, which a busy page passes.
    requestAnimationFrame(() => {
      w.frameAt = performance.now();
      if (TIMED) decide(img, w);
      else byFrames(img, w);
    });
  }
}

/** With Element Timing: when it reached the screen, once that’s known. @param {HTMLImageElement} img @param {Watch} w */
function decide(img, w) {
  const { entry, frameAt } = w;
  // Held until it’s in view, so its first paint is on the screen.
  if (!entry || frameAt === undefined) return;
  // Hidden meanwhile, its time is the time away: not known, so not held against it.
  timed(img, w, w.hidesAt === hides ? entry.renderTime - frameAt : 0);
}

if (TIMED)
  new PerformanceObserver((list) => {
    for (const e of /** @type {any[]} */ (list.getEntries())) {
      const w = e.element instanceof HTMLImageElement ? watched.get(e.element) : undefined;
      if (!w) continue;
      // 0 for a picture from another origin that doesn’t allow it: this is after its paint.
      w.entry = { renderTime: e.renderTime || performance.now() };
      decide(e.element, w);
    }
  }).observe({ type: 'element' });

let hides = 0;
addEventListener('visibilitychange', () => hides++);

/**
 * Without Element Timing the page’s own thread draws it, in the frame that starts at frameAt; the first task after that
 * frame runs once it’s drawn. Again from the next frame if the page was hidden meanwhile. @param {HTMLImageElement} img @param {Watch} w
 */
function byFrames(img, w) {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    port1.close();
    if (w.hidesAt === hides && !document.hidden) return timed(img, w, performance.now() - (w.frameAt ?? 0));
    w.hidesAt = hides;
    requestAnimationFrame(() => {
      w.frameAt = performance.now();
      byFrames(img, w);
    });
  };
  port2.postMessage(null);
}

/** @param {HTMLImageElement} img */
function done(img) {
  watched.delete(img);
  inView.unobserve(img);
}

/** @param {HTMLImageElement} img @param {Watch} w @param {number} ms */
function timed(img, w, ms) {
  done(img);
  img.dataset.drawn = '';
  took(w.url, ms);
}

/** What a picture took to reach the screen decides its note. @param {string} url @param {number} ms */
function took(url, ms) {
  settled.add(url);
  mine.delete(url);
  begun.delete(url);
  // Slow, its note stays: it was written before it was drawn.
  if (ms < TOO_LONG_MS) unnote(url);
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

// The page leaves: a picture not yet loaded and in view for TOO_LONG_MS held nothing yet, as a page left at once does.
// A page held on its own thread (WebKit) can’t run this, so its note stays; Chromium runs it while it waits on a
// drawing, and one waited on that long keeps its note.
addEventListener('pagehide', () => {
  const now = performance.now();
  for (const url of mine) if (now - (begun.get(url) ?? now) < TOO_LONG_MS) unnote(url);
});
