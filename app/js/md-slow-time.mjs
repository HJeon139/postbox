// When a guarded picture is shown and how long it took to reach the screen (md-slow.mjs).
//
// “Reached the screen”: Chromium draws pictures off the page’s own thread, so its frames go on while the screen waits,
// and only Element Timing says when the picture was on it. Where there’s no Element Timing (WebKit, Firefox), the
// page’s own thread draws, and the frame after the one that drew it says when.

import { afterPress } from './after-press.mjs';
import { anyway, begun, mine, note, TOO_LONG_MS, took } from './md-slow-notes.mjs';

const TIMED = PerformanceObserver.supportedEntryTypes?.includes('element') ?? false;

/**
 * seenAt: when it was first in view. frameAt: when the frame that draws it began here, and hidesAt the count of hides
 * then. shared: other new pictures were drawn in that frame. alone: a suspect, drawn in a frame of its own. focus: it
 * takes focus once it’s shown.
 * @typedef {{ url: string, inView?: boolean, seenAt?: number, frameAt?: number, hidesAt?: number, shared?: boolean,
 * alone?: boolean, entry?: { renderTime: number }, focus?: boolean }} Watch
 */
/** @type {WeakMap<HTMLImageElement, Watch>} */
export const watched = new WeakMap();

/** The pictures whose load event came: a browser can give an SVG with only a viewBox no natural size. @type {WeakSet<HTMLImageElement>} */
const arrived = new WeakSet();
/** The pictures whose error event came. @type {WeakSet<HTMLImageElement>} */
const broke = new WeakSet();
/**
 * Listens for a guarded picture’s load or failure from the start, even one already complete from the cache: one put
 * back by Draw it anyway may load, or fail, while it’s out of the page. @param {HTMLImageElement} img
 */
export function listen(img) {
  img.addEventListener('load', () => arrived.add(img), { once: true });
  img.addEventListener('error', () => broke.add(img), { once: true });
}
/** Loaded, not merely complete: a picture that failed is complete too, and is never shown here (failed). @param {HTMLImageElement} img */
const loaded = (img) => arrived.has(img) || (img.complete && img.naturalWidth > 0);
/**
 * Out of sight until it’s loaded and in view, even one this page is drawing already or the person drew anyway: then
 * the frame it’s timed from is the one that draws it. @param {HTMLImageElement} img @param {string} url
 * @param {boolean} [alone]  a suspect: drawn in a frame of its own, after any other suspect this page shows
 */
export function watch(img, url, alone = false) {
  const w = { url, alone };
  watched.set(img, w);
  // One that failed while it was out of the page says so now, as md-images.mjs and an image block do.
  if (broke.has(img)) return img.dispatchEvent(new Event('error'));
  img.setAttribute('elementtiming', 'pb-picture');
  img.dataset.held = '';
  img.addEventListener('load', () => unheld(img, w), { once: true });
  img.addEventListener('error', () => failed(img), { once: true });
  inView.observe(img);
}

/**
 * One that couldn’t load was never shown or noted, so it held nothing: what md-images.mjs says of it stands, and one it asks for
 * again is shown as it comes, untimed. @param {HTMLImageElement} img
 */
function failed(img) {
  if (!watched.has(img)) return;
  done(img);
  delete img.dataset.held;
}

const inView = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const img = /** @type {HTMLImageElement} */ (e.target);
    const w = watched.get(img);
    if (!w) continue;
    w.inView = e.isIntersecting;
    if (w.inView && w.seenAt === undefined) {
      w.seenAt = performance.now();
      setTimeout(() => overdue(img), TOO_LONG_MS);
    }
    unheld(img, w);
  }
});

/**
 * Checks a picture now, or once the press ends when a press holds its size (press-pictures.mjs): shown under that
 * hold, it isn’t drawn until the press ends, and the press would count as its drawing.
 * @param {HTMLImageElement} img @param {Watch} w
 */
function unheld(img, w) {
  if (img.style.height) afterPress(w, () => check(img));
  else check(img);
}

/**
 * No picture stays out of sight, whatever kept it there: TOO_LONG_MS after it was first in view, one still held is
 * shown as it is, untimed and with nothing noted, and one still drawing in a suspect’s turn gives the turn up. The
 * next one is drawn in a later frame, so it isn’t charged for this one. @param {HTMLImageElement} img
 */
function overdue(img) {
  const w = watched.get(img);
  if (!w) return;
  // Shown as it is, it’s still drawn: never in a suspect’s frame.
  if (img.dataset.held !== undefined) return crowded(w) ? void setTimeout(() => overdue(img)) : failed(img);
  nextTurn(img);
}

/**
 * Shows a held picture once it’s loaded and in view, noted first, so the note is in storage before any frame can draw
 * it and a picture never loaded is never noted. Then times it from the start of the frame that draws it: work the page
 * did before that frame isn’t the picture’s. @param {HTMLImageElement} img
 */
function check(img) {
  const w = watched.get(img);
  if (!w?.inView || !loaded(img) || waiting(img, w)) return;
  if (img.dataset.held !== undefined && crowded(w)) return void setTimeout(() => check(img));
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
    batch.push([img, w]);
    if (batch.length === 1) requestAnimationFrame(drawing);
  }
}

/** The pictures shown since the last frame began, which the next one draws together. @type {[HTMLImageElement, Watch][]} */
let batch = [];
/** The frame that draws a batch begins. Now, not the frame’s own time: that’s when it was due, which a busy page passes. */
function drawing() {
  const at = performance.now();
  const these = batch;
  batch = [];
  for (const [img, w] of these) {
    w.frameAt = at;
    w.shared = these.length > 1 && !w.alone;
    if (TIMED) decide(img, w);
    else byFrames(img, w);
  }
}

/**
 * Whether a picture would share its frame with a suspect’s turn, which is drawn with no other picture: then it waits
 * for a frame of its own. @param {Watch} w
 */
function crowded(w) {
  return w.alone ? batch.length > 0 : batch.some(([, other]) => other.alone);
}

/** The suspect being drawn now, and the ones waiting their turn. @type {HTMLImageElement | null} */
let alone = null;
/** @type {Set<HTMLImageElement>} */
const turns = new Set();
/** Whether a suspect waits for the one being drawn. One taken out of the page gives up its turn. @param {HTMLImageElement} img @param {Watch} w */
function waiting(img, w) {
  if (!w.alone || alone === img) return false;
  if (alone?.isConnected) {
    turns.add(img);
    return true;
  }
  alone = img;
  turns.delete(img);
  return false;
}
/** The next suspect’s turn, once one is timed. @param {HTMLImageElement} img */
function nextTurn(img) {
  if (alone !== img) return;
  alone = null;
  for (const next of turns) {
    turns.delete(next);
    if (!next.isConnected) continue;
    check(next);
    if (alone) return;
  }
}

/** With Element Timing: when it reached the screen, once that’s known. @param {HTMLImageElement} img @param {Watch} w */
function decide(img, w) {
  const { entry, frameAt } = w;
  // Held until it’s in view, so its first paint is on the screen.
  if (!entry || frameAt === undefined) return;
  if (w.hidesAt === hides) timed(img, w, entry.renderTime - frameAt);
  else again(img, w);
}

/**
 * Hidden meanwhile, its time is partly the time away. Element Timing tells only an element’s first paint, so a copy
 * of it takes its place and is timed from the next frame the page is seen, as the frame path is.
 * @param {HTMLImageElement} img @param {Watch} w
 */
function again(img, w) {
  const copy = /** @type {HTMLImageElement} */ (img.cloneNode());
  done(img);
  img.replaceWith(copy);
  watch(copy, w.url, w.alone);
  const next = /** @type {Watch} */ (watched.get(copy));
  next.focus = document.activeElement === img || w.focus;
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
  nextTurn(img);
}

/** @param {HTMLImageElement} img @param {Watch} w @param {number} ms */
function timed(img, w, ms) {
  done(img);
  img.dataset.drawn = '';
  took(w.url, ms, w.shared);
}
