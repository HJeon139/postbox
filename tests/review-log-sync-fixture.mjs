// A room whose review journal and event log sync slowly, or fail, for #2602’s tests of what the person’s answer to a
// review waits on (tests/review-answer-log-sync.test.mjs, tests/review-answer-log-fail.test.mjs).

import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { Store } from '../server/store.mjs';
import { room as requiredRoom } from './review-required-fixture.mjs';
import { deferred, handleWith } from './store-jsonl-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

export const SYNC = 150;
export const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const inReviews = (/** @type {string} */ path) => /[/\\]reviews[/\\]/.test(path);
const eio = (/** @type {string} */ what) => Object.assign(new Error(`${what} failed`), { code: 'EIO' });

/**
 * What of an event shows the person their answer is done: its patch of the review, or its line in the conversation. An
 * agent’s turn that reads it later marks it read, which says nothing new of it. @param {any} ev
 */
const shownBy = (ev) => {
  if (ev?.type === 'item.patch' && ev.data.patch?.answer && !ev.data.patch.answer.read) return 'answer';
  if (ev?.type === 'item.add' && ev.data.item?.kind === 'voice') return 'line';
  return null;
};

/**
 * A room on disk whose review journal syncs in `journal` ms and whose event log syncs in `log` ms, or when `pause` is let
 * go, or fails while `fail` is set. `heard` is what its pages hear of an answer, as server/live-streams.mjs hears it,
 * each with the seq the log was synced through then.
 */
export async function logRoom() {
  const dir = tempDir('pb-review-log-');
  const control = { journal: 0, log: 0, /** @type {Promise<void> | null} */ pause: null, /** @type {'' | 'write' | 'sync'} */ fail: '', syncing: 0 };
  const open = async (/** @type {any} */ path, /** @type {any} */ flags, /** @type {any} */ mode) => {
    const handle = await fsp.open(path, flags, mode);
    const at = String(path);
    if (/[/\\]events-\d+\.jsonl$/.test(at))
      return handleWith(handle, {
        sync: async () => {
          control.syncing++;
          try {
            await (control.pause ?? sleep(control.log));
            if (control.fail === 'sync') throw eio('the event log’s sync');
            return await handle.sync();
          } finally {
            control.syncing--;
          }
        },
        write: (/** @type {any[]} */ ...args) => (control.fail === 'write' ? Promise.reject(eio('the event log’s write')) : handle.write(...args)),
      });
    if (at.endsWith('.jsonl') && inReviews(at)) return handleWith(handle, { sync: () => sleep(control.journal).then(() => handle.sync()) });
    return handle;
  };
  const store = await new Store(dir, { io: /** @type {any} */ ({ ...fsp, open }) }).load();
  const s = requiredRoom({ store });
  /** @type {{ what: string, seq: number, saved: number, at: number }[]} */
  const heard = [];
  store.subscribe((/** @type {any} */ ev) => {
    const what = shownBy(ev);
    if (what) heard.push({ what, seq: ev.seq, saved: store.savedThrough, at: performance.now() });
  });
  /** The person’s answer with one comment: how long until it was answered, and the log synced through what seq then. @param {string} text */
  const answer = async (text) => {
    const from = performance.now();
    await answerIn(s.rt, s.t.id, s.item().id, text);
    return { ms: performance.now() - from, saved: store.savedThrough };
  };
  /** Holds every log sync until the returned function lets them go. */
  const held = () => {
    const gate = deferred();
    control.pause = /** @type {Promise<void>} */ (gate.promise);
    return () => {
      control.pause = null;
      gate.resolve(undefined);
    };
  };
  const review = () => store.pending.item(s.t.id, s.item().id).review;
  // turns: each agent’s turn as it began, which `heard` of the pages would hide.
  return { ...s, turns: s.heard, dir, control, heard, answer, held, review, said: () => saidIn(s.rt, s.t.id, s.item().id) };
}

/** @typedef {Awaited<ReturnType<typeof logRoom>>} Room */

/** The words of a review’s comments, in the order they were sent. @param {any} rt @param {string} threadId @param {string} itemId */
export const saidIn = (rt, threadId, itemId) =>
  rt.apps.reviews.read(threadId, itemId, async (/** @type {any} */ book) =>
    [...(await rt.apps.reviews.all(book)).comments.values()].flat().map((/** @type {any} */ c) => c.text),
  );

/** The person’s answer with one comment. @param {any} rt @param {string} threadId @param {string} itemId @param {string} text */
const answerIn = (rt, threadId, itemId, text) =>
  rt.act(threadId, itemId, 'submit', { verdict: 'comment', comments: [{ line: 3, text }] }, rt.store.item(threadId, itemId).revision ?? 1, null);

/** A room whose review has a journal and one answer, with slow syncs from here on. */
export async function answered() {
  const s = await logRoom();
  await s.answer('Why first?');
  await s.store.flush();
  s.heard.length = 0;
  Object.assign(s.control, { journal: SYNC, log: SYNC });
  return s;
}

/** As answered(), with the author’s turn from that answer over, so the next answer is what would start its turn. */
export async function idle() {
  const s = await answered();
  await s.done();
  await s.store.flush();
  return s;
}

/** Waits until the event log’s sync is running. @param {Room} s */
export async function logSyncing(s) {
  for (let i = 0; i < 200 && !s.control.syncing; i++) await sleep(5);
  assert.ok(s.control.syncing, 'the event log’s sync is running');
}

/** Each thing heard was heard with the log synced through it, and the reply with it synced through all. @param {Room} s @param {number} saved */
export function syncedWhenShown(s, saved) {
  for (const h of s.heard) assert.ok(h.saved >= h.seq, `its ${h.what} (${h.seq}) was heard with the log synced through ${h.saved}`);
  assert.ok(saved >= Math.max(...s.heard.map((h) => h.seq)), `answered with the log synced through ${saved}`);
}

/** Ends a room’s turns and closes its store. @param {Room} s */
export async function closed(s) {
  await s.done();
  await s.store.close();
}
