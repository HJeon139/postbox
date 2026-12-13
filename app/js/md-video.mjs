// A review’s videos (#2219, designs/architecture/review-media.md, “On the page”): each plays in a box of one size, and
// goes on playing when its block is drawn again. The renderer gives a video no address (img, shared/markdown-inline.mjs),
// so one drawn again asks for nothing until it’s known that no player is there to take its place.

import { nameOf, nameStill } from './md-still.mjs';

/** A video’s box, or a moving picture’s held still (md-still.mjs), once it has started: what a redraw keeps. */
const STARTED = '.md-player[data-on], .md-still';
/** The places for them in a block just drawn. */
const PLACES = '.md-player:not([data-on]), img.md-img[data-moves]';

/** How far past the edge of what shows a video starts to load, as a lazy picture does: a room can have many. */
const NEAR = '1000px 0px';
/**
 * Starts each video as its box comes near what shows. scrollMargin reaches past the edge of a box that scrolls, a thread’s
 * panel or a review full screen; without it, a video there starts as it shows.
 */
const near = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) start(/** @type {HTMLElement} */ (target));
      // Started, or drawn again since and gone from the page.
      if (isIntersecting || !target.isConnected) near.unobserve(target);
    }
  },
  /** @type {any} */ ({ rootMargin: NEAR, scrollMargin: NEAR }),
);

/** Has each video in root that a redraw gave no player start once it’s near. @param {Element} root */
export function loadPlayers(root) {
  for (const box of root.querySelectorAll('.md-player:not([data-on])')) near.observe(box);
}

/** @param {HTMLElement} box */
function start(box) {
  const video = /** @type {HTMLVideoElement} */ (box.querySelector('video'));
  box.dataset.on = '';
  video.src = video.dataset.src ?? '';
}

/** Whether a place is on a line a diff removed: the same file can be on the line that replaced it. @param {Element} el */
const removed = (el) => Number(!!el.closest('.rv-line.del, .rv-u.del'));
/** In the order a file’s players take their places: as the draft names them, removed lines last. @param {HTMLElement[]} els */
const inOrder = (els) => els.sort((a, b) => removed(a) - removed(b));

/**
 * Moves each player old has to its place in next, the same block drawn again, both on the page: a file’s first player to
 * the first place that names it, and so on. In one task, so a video that plays goes on (it would stop by the next); with
 * moveBefore where there is one, so it stays in the browser’s own full screen too. One whose file couldn’t be had isn’t
 * moved: it may be there now. old and next can be one element, which then holds both.
 * @param {Element} old @param {Element} next
 */
export function keepPlayers(old, next) {
  const had = inOrder([.../** @type {NodeListOf<HTMLElement>} */ (old.querySelectorAll(STARTED))].filter((p) => p.dataset.gone === undefined));
  if (!had.length) return;
  for (const place of inOrder([.../** @type {NodeListOf<HTMLElement>} */ (next.querySelectorAll(PLACES))])) {
    if (place.closest('.md-still')) continue;
    const at = had.findIndex((p) => p.dataset.copy === place.dataset.copy);
    if (at < 0) continue;
    const [player] = had.splice(at, 1);
    rename(player, place);
    if ('moveBefore' in Element.prototype && place.isConnected && player.isConnected) {
      /** @type {any} */ (place.parentNode).moveBefore(player, place);
      place.remove();
    } else place.replaceWith(player);
  }
}

/** A revision can reword a file’s alt text: the player is named as its new place is. @param {HTMLElement} player @param {HTMLElement} place */
function rename(player, place) {
  const img = player.querySelector('img');
  if (img && place instanceof HTMLImageElement) {
    img.alt = place.alt;
    nameStill(player, nameOf(img));
    return;
  }
  const name = place.querySelector('video')?.getAttribute('aria-label') ?? '';
  player.querySelector('video')?.setAttribute('aria-label', name);
  // What’s said of it names it too.
  const said = player.querySelector('.md-name');
  if (said) said.textContent = `“${name}”`;
}
