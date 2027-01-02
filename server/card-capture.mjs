// Taking a card’s picture, and keeping it while it’s true (designs/architecture/card-pictures.md): each is of one card, as
// what it holds and the person’s window draw it. card-pictures.mjs decides who gets one.

import { createHash } from 'node:crypto';
import { drawInTurn, hurry, LATE, WAIT_MS } from './card-queue.mjs';
import { answerIn } from './view-app/consent.mjs';
import { viewOf } from './view-app/view-of.mjs';

/** @typedef {import('./view-app/card-parts.mjs').CardParts} CardParts */
/** A card: the thread it’s in, and its item. @typedef {{ threadId: string, item: any }} Card */
/** @typedef {import('./card-queue.mjs').Job<CardParts>} Capture */

/** How many cards’ pictures are kept in memory, the newest, so an author and its reviewers share one capture. */
const KEPT = 24;

/** Each Postbox’s captures, by what each is of. @type {WeakMap<object, Map<string, Capture>>} */
const captures = new WeakMap();

/** Keeps a map’s newest `most`. @param {Map<string, any>} map @param {number} most */
export function trim(map, most) {
  for (const key of map.keys()) {
    if (map.size <= most) return;
    map.delete(key);
  }
}

/** @param {unknown} what */
export const hashOf = (what) => createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 32);

/** All a card’s picture shows: the whole item, so its answer and a review’s state too, and the person’s window. @param {any} rt @param {any} item */
function drawnAs(rt, item) {
  const { width, height, column, theme } = viewOf(rt).windowNow();
  return `${item.id} ${hashOf([item, width, height, column, theme])}`;
}

/** Whether the person allowed the browser and it’s here, was never asked, or neither. @param {any} rt @returns {'ready' | 'unasked' | 'none'} */
export function browserNow(rt) {
  const view = viewOf(rt, { ifAny: true });
  const status = view?.browser.status() ?? 'no-package';
  if (!view || status === 'no-package') return 'none';
  const answer = answerIn(view.dir);
  if (answer === 'unasked') return 'unasked';
  return answer === 'allowed' && status === 'ready' ? 'ready' : 'none';
}

/**
 * The card’s capture: the one kept, or one asked for now (card-queue.mjs). It’s kept only when it drew the whole card and the card is still
 * what it was, so the next call tries again. @param {any} rt @param {Card} card
 * @param {{ asked?: boolean }} [o]  asked: an agent’s view_app @returns {Capture}
 */
export function captureOf(rt, { threadId, item }, o) {
  let kept = captures.get(rt);
  if (!kept) captures.set(rt, (kept = new Map()));
  const key = drawnAs(rt, item);
  const had = kept.get(key);
  if (had) {
    if (o?.asked) hurry(rt, had);
    return had;
  }
  const view = viewOf(rt);
  const capture = drawInTurn(rt, (signal) => view.browser.captureCard({ origin: view.origin(), threadId, itemId: item.id, ...view.windowNow(), signal }), o);
  const drop = () => {
    if (kept.get(key) === capture) kept.delete(key);
  };
  capture.parts.then((p) => {
    const now = rt.store.item(threadId, item.id);
    if (p.unfinished || !now || drawnAs(rt, now) !== key) drop();
  }, drop);
  kept.set(key, capture);
  trim(kept, KEPT);
  return capture;
}

/** A capture’s pictures, unless it’s late or the turn is stopped first. @param {Capture} capture @param {AbortSignal} [signal] @returns {Promise<CardParts>} */
export function inTime({ parts, at }, signal) {
  /** @type {NodeJS.Timeout} */
  let timer;
  let stopped = () => {};
  const late = new Promise((_, no) => {
    timer = setTimeout(() => no(new Error(LATE)), Math.max(0, at + WAIT_MS - Date.now()));
    timer.unref();
    stopped = () => no(new Error('the turn was stopped.'));
    if (signal?.aborted) stopped();
    signal?.addEventListener('abort', stopped, { once: true });
  });
  return Promise.race([parts, late]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stopped);
  });
}
