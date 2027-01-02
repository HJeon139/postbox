// When the standing-ask reader reads (designs/architecture/walk-away-uat.md, “What stays in front of agents”, “When”):
// once a thread has been quiet for a while after the person’s message, or their answer to a block that isn’t the
// stand-in’s. Each new word of theirs restarts the wait, and a thread has one call at a time. Not the summary’s timer,
// which waits from a turn’s end (server/thread-summary.mjs).

import { standInAnswer } from './stand-in-away.mjs';
import { readStanding } from './standing-reader.mjs';
import { SUMMARY_DELAY_MS } from './thread-summary.mjs';

/**
 * Each runtime’s waits: thread id → its timer; the threads whose call is under way; and those whose wait ended during
 * it, which wait again once it ends. @type {WeakMap<object, { timers: Map<string, any>, reading: Set<string>, again: Set<string> }>}
 */
const waits = new WeakMap();

/**
 * Whether an item is the person’s word that starts the wait: a message that isn’t a command, or an answer to a block
 * that isn’t the stand-in’s. Not Postbox’s own lines in their voice, which answer no block. @param {any} rt @param {any} it
 */
const startsWait = (rt, it) =>
  !it?.removed &&
  ((it?.kind === 'user' && Boolean(it.text?.trim()) && !it.text.startsWith('/')) ||
    (it?.kind === 'voice' && Boolean(it.blockItemId) && !standInAnswer(rt, it)));

/** Listens for the person’s words until Postbox closes (runtime-close.mjs). @param {any} rt */
export function watchStanding(rt) {
  if (waits.has(rt)) return;
  waits.set(rt, { timers: new Map(), reading: new Set(), again: new Set() });
  rt.bus.on('item.added', ({ threadId, item }) => {
    if (startsWait(rt, item)) waitIn(rt, threadId);
  });
}

/**
 * Starts a thread’s wait again. Its end reads the person’s new words, unless the store is closed (their next words
 * wait again) or a call is under way there (the wait starts again when it ends). A call that left words unread waits
 * again too. The wait is rt.config.setTimer’s when a test gives one, as the summary’s is. @param {any} rt @param {string} threadId
 */
export function waitIn(rt, threadId) {
  const w = waits.get(rt);
  if (!w) return;
  clearTimeout(w.timers.get(threadId));
  const setTimer = rt.config?.setTimer ?? setTimeout;
  const timer = setTimer(() => {
    w.timers.delete(threadId);
    if (!rt.store.writable) return;
    if (w.reading.has(threadId)) return void w.again.add(threadId);
    w.reading.add(threadId);
    readStanding(rt, threadId)
      .then((r) => {
        if (r.more && !r.failed) w.again.add(threadId);
      })
      .catch(() => {}) // a read that throws is an outage: the next of the person’s words reads again
      .finally(() => {
        w.reading.delete(threadId);
        if (w.again.delete(threadId)) waitIn(rt, threadId);
      });
  }, rt.config?.standingDelayMs ?? SUMMARY_DELAY_MS);
  timer?.unref?.();
  w.timers.set(threadId, timer);
}

/** Clears every wait, as Postbox closes: no call starts after, and the person’s words start none. @param {any} rt */
export function stopStanding(rt) {
  const w = waits.get(rt);
  if (!w) return;
  for (const timer of w.timers.values()) clearTimeout(timer);
  // A call under way ends without waiting again: waitIn finds no waits.
  waits.delete(rt);
}
