// What the specs of a read’s ask and the turn it starts share (#2581, server/review-picture-asks.mjs): a room whose
// reader, alpha, isn’t asked to review, on a backend that opens pictures as files, and reads from its host turn. The
// review is gamma’s (sg): an author asks for none of its own review’s pictures.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { pictureParts } from '../server/adapters/turn-pictures.mjs';
import { onTool } from '../server/remote/turns-tools.mjs';
import { recordPatch } from '../server/review-picture-record.mjs';
import { holdOpen, room } from './review-pictures-room.mjs';

export const FILES = { promptImages: 'files' };
let calls = 0;
export const names = (/** @type {any} */ g) => (g?.message?.pictures?.given ?? []).map((/** @type {any} */ p) => p.name);
export const checks = (/** @type {any} */ f) =>
  f.rt.delivery
    .inbox(f.sa.id)
    .filter((/** @type {any} */ e) => e.source === 'check')
    .map((/** @type {any} */ e) => e.state);
/** A session’s ask of a review: the record’s, or, on a tree from before it, its own field. @param {any} se @param {string} id */
export const askOf = (se, id) => se?.reviewPictures?.[id]?.ask ?? se?.pictureAsks?.[id];
export const ask = (/** @type {any} */ f) => askOf(f.rt.store.pending.session(f.sa.id), f.item().id);
/** The names alpha’s ask still waits for: an ask that keeps none (one from before they were kept) waits for all of revision 1’s, which beta’s first turn carried. @param {any} f */
export const open = (f) => {
  const a = ask(f);
  return !a ? [] : (a.names ?? names(f.asked()));
};

/** A room as a test starts in it: the turn gamma’s review’s first ask ends in (beta’s, which didn’t review) is over. @param {any} [figures] */
export async function roomOf(figures, o) {
  const f = await room(figures, FILES, { author: 'gamma', ...o });
  await sleep(20);
  await f.idle();
  return f;
}

/** Waits until alpha has had n turns, or a while, and no turn runs. @param {any} f @param {number} n */
export async function turnsUpTo(f, n) {
  for (let i = 0; i < 50 && f.turnsOf('alpha').length < n; i++) await sleep(10);
  await sleep(20);
  await f.idle();
}

/**
 * A tool call from a host turn of se’s, as onTool answers a host’s call, whose daemon carries no pictures: its text.
 * @param {any} f @param {string} name @param {any} args @param {any} [se] @param {{ wire?: any[] }} [o]  wire: what was sent, each message
 */
export async function hostCall(f, name, args, se = f.sa, o = {}) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(se.id), remote: { hostId: 'h1' } };
  const send = (/** @type {any} */ m) => {
    wire = m;
    o.wire?.push(m);
    return true;
  };
  const rts = { rt: f.rt, needed: new Map([['h1', { link: { send } }]]), applying: new Set(), byTurn: new Map([['ht', { sessionId: se.id, rt }]]) };
  await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht', id: `c${++calls}`, name, args });
  assert.equal(wire.ok, true, wire.text);
  assert.equal(wire.images, undefined);
  return /** @type {string} */ (wire.text);
}

/**
 * A read_message of the review, or the one of o.id, from a host turn of se’s (hostCall).
 * @param {any} f @param {any} [se] @param {{ wire?: any[], id?: string }} [o]
 */
export const hostRead = (f, se = f.sa, o = {}) => hostCall(f, 'read_message', { id: o.id ?? 'viz' }, se, o);

/**
 * se’s agent no longer has the review’s pictures it got, as when its backend starts its conversation over
 * (picturesForgotten), for this review alone: a reread asks for them again, where one of pictures it has asks for none.
 * @param {any} f @param {any} [se] @param {string} [id]
 */
export const forgotten = (f, se = f.sa, id = f.item().id) =>
  f.rt.sessions.update(se.id, (/** @type {any} */ s) => {
    const r = s.reviewPictures?.[id];
    // As images, as files to open, or only named: none of them is had (#2581 keeps the three apart).
    return (r && recordPatch(s, id, r.revision, r.scope, ({ filed: _f, named: _n, ...x }) => ({ ...x, names: [] }))) ?? {};
  });

/** Queues n turns of alpha’s that only reply, as the ones an ask starts do. @param {any} f @param {number} n */
export const replies = (f, n) => {
  for (let i = 0; i < n; i++) f.adapter.queue('alpha', async (/** @type {any} */ c) => c.text('Figures received.'));
};

/** A turn of alpha’s that reads the review count times on its host and replies: the texts, and the turns since. @param {any} f @param {number} [count] @param {number} [follow] */
export async function reads(f, count = 1, follow = 1) {
  const before = f.turnsOf('alpha').length;
  const texts = await f.during('alpha', async (/** @type {any} */ c) => {
    const out = [];
    for (let i = 0; i < count; i++) out.push(await hostRead(f));
    replies(f, follow);
    c.text('Read it.');
    return out;
  });
  await turnsUpTo(f, before + 1 + follow);
  return { texts, turns: f.turnsOf('alpha').slice(before).map(names) };
}

export const promised = /Postbox sends these with your next turn’s message, which starts once this turn ends: /;

/**
 * beta reads a review on its host once it no longer has its pictures (forgotten), which asks for them; its follow-up
 * is taken, and fitting the second when the author replaces both. With stop, the person stops beta’s turn then, and this waits for it to exit. Returns the parts
 * the follow-up’s adapter got. @param {any} f
 */
export async function editWhileTaken(f, stop = false) {
  /** @type {any} */
  let held;
  /** @type {any[]} */
  let serialized = [];
  /** @type {() => void} */
  let holding = () => {};
  const hook = new Promise((resolve) => (holding = () => resolve(undefined)));
  const readers = f.during('beta', async (/** @type {any} */ c) => {
    forgotten(f, f.sb);
    assert.match(await hostRead(f, f.sb), /starts once this turn ends: a\.png/);
    held = holdOpen(f.asked().message.pictures.given[1].path);
    holding();
    f.adapter.queue('beta', async (/** @type {any} */ cc) => {
      serialized = pictureParts(f.turnsOf('beta').at(-1).message);
      cc.text('Follow-up.');
    });
    c.text('Read.');
  });
  await hook;
  await held.ready;
  /** @type {(a: any) => void} */
  let editDone = () => {};
  const edited = new Promise((resolve) => (editDone = resolve));
  const authors = f.during(f.author, async (/** @type {any} */ c) => {
    editDone(await f.mcp(c, f.sg, 'update_block', { block: f.block('revision 2 ![b](figs/b.png)', ['b.png']) }));
    c.text('Updated.');
  });
  /** @type {any} */
  let stopped;
  try {
    const answer = await edited;
    assert.equal(answer.result.isError, false, answer.result.content[0].text);
    assert.equal(
      f.rt.delivery.inbox(f.sb.id).find((/** @type {any} */ e) => e.retryId?.startsWith('review-pictures '))?.state,
      'taken',
      'the follow-up was taken before the edit',
    );
  } finally {
    if (stop) {
      stopped = f.rt.turns.get(f.sb.id);
      f.rt.stop(f.sb.id, { by: 'you' });
    }
    held.release();
    fs.promises.open = held.real;
    syncBuiltinESMExports();
  }
  await Promise.all([readers, authors, stopped?.exited]);
  return serialized;
}
