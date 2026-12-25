// A reviewer on a host whose read can’t carry a picture asks for it again by name (read_message’s pictures), and it’s
// due again with its next turn. That doesn’t undo its having had it: a verdict in the turn that asked records what it
// had, not not-received (#2731; designs/architecture/review-pictures.md, “The record”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onTool } from '../server/remote/turns-tools.mjs';
import { png } from './png.mjs';
import { ask, names, replies, roomOf, turnsUpTo } from './review-pictures-asks-room.mjs';

let calls = 0;
/** A read_message from a host turn of alpha’s, with these arguments, as onTool answers it: its text. @param {any} f @param {any} [args] */
async function hostRead(f, args = {}) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(f.sa.id), remote: { hostId: 'h1' } };
  const link = { send: (/** @type {any} */ m) => (wire = m) && true };
  const rts = { rt: f.rt, needed: new Map([['h1', { link }]]), applying: new Set(), byTurn: new Map([['ht', { sessionId: f.sa.id, rt }]]) };
  await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht', id: `c${++calls}`, name: 'read_message', args: { id: 'viz', ...args } });
  assert.equal(wire.ok, true, wire.text);
  return /** @type {string} */ (wire.text);
}

/** alpha asks for chart.png again by name on its host, then approves in the same turn: the read’s text. @param {any} f @param {any} c */
async function rereadThenApprove(f, c) {
  const text = await hostRead(f, { pictures: ['chart.png'] });
  const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
  assert.equal(out.result.isError, false, out.result.content[0].text);
  c.text('Approved.');
  return text;
}

const entryOf = (/** @type {any} */ f) => (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'alpha').at(-1);
const recordOf = (/** @type {any} */ f) => f.rt.store.pending.session(f.sa.id).reviewPictures?.[f.item().id];

test('#2731 a verdict after a named re-read on a host still records what the reviewer had in an earlier turn', async () => {
  const f = await roomOf({ 'chart.png': png(40, 30), 'b.png': png(30, 20) });
  // Its first read asks, and the turn that ask starts gives both as files to open, which settle as had.
  await f.during('alpha', async (/** @type {any} */ c) => {
    await hostRead(f);
    replies(f, 1);
    c.text('Read it.');
  });
  await turnsUpTo(f, 3);
  assert.deepEqual(recordOf(f).filed?.sort(), ['b.png', 'chart.png'], 'both had, as files to open');
  const before = f.turnsOf('alpha').length;
  const text = await f.during('alpha', async (/** @type {any} */ c) => {
    const t = await rereadThenApprove(f, c);
    replies(f, 1);
    return t;
  });
  assert.match(text, /Postbox sends these with your next turn’s message, which starts once this turn ends: chart\.png\./);
  assert.equal(entryOf(f).pictures, 'files-given', 'it had both when it approved, though one is due again');
  await turnsUpTo(f, before + 2);
  assert.deepEqual(names(f.turnsOf('alpha').at(-1)), ['chart.png'], 'and the next turn still carries the one it asked for');
  assert.deepEqual(ask(f)?.names ?? [], [], 'which settles the ask');
});

test('#2731 a verdict after a named re-read on a host records what the turn that asked had carried', async () => {
  const f = await roomOf({ 'chart.png': png(40, 30) });
  const before = f.turnsOf('alpha').length;
  await f.during('alpha', async (/** @type {any} */ c) => {
    await hostRead(f);
    // The turn that ask starts carries the picture; in it, alpha asks for it again by name, and approves.
    f.adapter.queue('alpha', async (/** @type {any} */ c2) => {
      await rereadThenApprove(f, c2);
      replies(f, 1);
    });
    c.text('Read it.');
  });
  await turnsUpTo(f, before + 3);
  assert.deepEqual(names(f.turnsOf('alpha')[before + 1]), ['chart.png'], 'the ask’s turn carried it');
  assert.equal(entryOf(f).pictures, 'files-given');
  assert.deepEqual(names(f.turnsOf('alpha')[before + 2]), ['chart.png'], 'and the turn after carries it again, as asked');
});

test('#2731 a picture asked for again that the reviewer never had is still not-received', async () => {
  const f = await roomOf({ 'chart.png': png(40, 30) });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const text = await rereadThenApprove(f, c);
    assert.match(text, /chart\.png/);
    replies(f, 1);
  });
  assert.equal(entryOf(f).pictures, 'not-received');
  await turnsUpTo(f, 3);
});
