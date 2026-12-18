// What a page knows of the pictures it’s drawing, and the note it keeps of each in this browser’s storage, before it
// can be drawn (md-slow.mjs).

/**
 * From shown to on the screen, longer than this held the page, and the next page says so instead of drawing it. A
 * picture the review takes draws in well under it; one that holds a page takes seconds. Not a setting: it’s what
 * “holds the page” means here.
 */
export const TOO_LONG_MS = 2000;

const KEY = 'pb-drawing:';
/** A note’s value for a picture drawn in a slow frame with others: any of them may be the slow one. */
const SUSPECT = 'suspect';

// Storage can be full, refused or missing: then no note is kept, and pictures are drawn as before.
/**
 * Whether a page noted a picture and didn’t see it reach the screen in time (held), or saw it in a slow frame it drew
 * with others (suspect). @param {string} url @returns {'held' | 'suspect' | null}
 */
export function noted(url) {
  try {
    const value = localStorage.getItem(KEY + url);
    if (value === null) return null;
    return value === SUSPECT ? 'suspect' : 'held';
  } catch {
    return null;
  }
}
/** Before it can be drawn. @param {string} url */
export const note = (url) => write(url, new Date().toISOString());
/** @param {string} url @param {string} value */
function write(url, value) {
  try {
    localStorage.setItem(KEY + url, value);
  } catch {
    // Not kept: it’s drawn as before.
  }
}
/** @param {string} url */
export function unnote(url) {
  try {
    localStorage.removeItem(KEY + url);
  } catch {
    // Storage refused: there was no note.
  }
}

/** Addresses this page noted and hasn’t timed yet. @type {Set<string>} */
export const mine = new Set();
/** Of those, when each was first loaded and in view, so its drawing may have begun. @type {Map<string, number>} */
export const begun = new Map();
/** Addresses timed in this page, or drawn anyway here: drawn again as they are. @type {Set<string>} */
export const settled = new Set();
/** Addresses the person drew anyway in this page: their note is another page’s, and stays if they’re slow again. @type {Set<string>} */
export const anyway = new Set();

/**
 * What a picture took to reach the screen decides its note. In a slow frame it drew with others, it’s a suspect: the
 * next page draws it in a frame of its own to see. Slow alone, its note stays as it was written before it was drawn,
 * unless this page left it for the back-forward cache and came back: then it holds once more at most.
 * @param {string} url @param {number} ms @param {boolean} [shared]  drawn in its frame with other new pictures
 */
export function took(url, ms, shared = false) {
  settled.add(url);
  mine.delete(url);
  begun.delete(url);
  if (ms < TOO_LONG_MS) unnote(url);
  else if (shared) write(url, SUSPECT);
}

// The page leaves: a picture not yet loaded and in view for TOO_LONG_MS held nothing yet, as a page left at once does.
// A page held on its own thread (WebKit) can’t run this, so its note stays; Chromium runs it while it waits on a
// drawing, and one waited on that long keeps its note.
addEventListener('pagehide', () => {
  const now = performance.now();
  for (const url of mine) if (now - (begun.get(url) ?? now) < TOO_LONG_MS) unnote(url);
});
