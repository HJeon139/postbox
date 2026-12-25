// #2581, round 13: read_message’s pictures on a host whose agent sees no image in a tool’s answer (Kiro here, Codex the
// same). Such a read can’t carry them, so a named one asks for exactly those, and the next turn carries them: the one
// case where `pictures` starts a turn, as without it a hosted reviewer could never see a picture again. It is an
// ordinary ask, held to the same limits (FOLLOW_UPS a revision, ASKS a session). A plain reread of pictures the reader
// has starts no turn.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onTool } from '../server/remote/turns-tools.mjs';
import { png } from './png.mjs';
import { ask, FOLLOW_UPS, names, reads, replies, roomOf, turnsUpTo } from './review-pictures-asks-room.mjs';

let calls = 0;
/** A read_message from a host turn of alpha’s, with these arguments, as onTool answers it: its text. @param {any} f @param {any} [args] */
async function hostRead(f, args = {}) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(f.sa.id), remote: { hostId: 'h1' } };
  const rts = {
    rt: f.rt,
    needed: new Map([['h1', { link: { send: (/** @type {any} */ m) => (wire = m) && true } }]]),
    applying: new Set(),
    byTurn: new Map([['ht', { sessionId: f.sa.id, rt }]]),
  };
  await onTool(/** @type {any} */ (rts), 'h1', { turn: 'ht', id: `c${++calls}`, name: 'read_message', args: { id: 'viz', ...args } });
  assert.equal(wire.ok, true, wire.text);
  return /** @type {string} */ (wire.text);
}

/** alpha has both pictures: its first read asked, and the turn that ask started carried them. */
async function hadBoth() {
  const f = await roomOf({ 'chart.png': png(40, 30), 'b.png': png(30, 20) });
  const { turns } = await reads(f);
  assert.deepEqual([...turns.at(-1)].sort(), ['b.png', 'chart.png'], 'the ask’s turn carried both');
  return f;
}

test('#2581 a hosted reviewer’s named read asks for exactly those pictures, and its next turn carries them', async () => {
  const f = await hadBoth();
  const before = f.turnsOf('alpha').length;
  const text = await f.during('alpha', async (/** @type {any} */ c) => {
    const t = await hostRead(f, { pictures: ['chart.png'] });
    replies(f, 1);
    c.text('Asked.');
    return t;
  });
  assert.match(text, /Postbox sends these with your next turn’s message, which starts once this turn ends: chart\.png\./);
  await turnsUpTo(f, before + 2);
  assert.deepEqual(names(f.turnsOf('alpha').at(-1)), ['chart.png'], 'exactly the one named');
});

test('#2581 a hosted plain reread of pictures it has starts no turn and asks for nothing', async () => {
  const f = await hadBoth();
  const before = f.turnsOf('alpha').length;
  const text = await f.during('alpha', async (/** @type {any} */ c) => {
    const t = await hostRead(f);
    c.text('Read.');
    return t;
  });
  assert.match(text, /If you no longer have one, read_message \{ id: "it_\w+", pictures: \["chart\.png"\] \} gives it again\./);
  await turnsUpTo(f, before + 2);
  assert.equal(f.turnsOf('alpha').length, before + 1, 'no turn but the one that read');
  assert.deepEqual(ask(f)?.names ?? [], [], 'and its ask owes nothing');
});

test('#2581 a hosted named read counts against the follow-ups a revision may start', async () => {
  const f = await hadBoth();
  // Its first read’s ask started one of the revision’s FOLLOW_UPS.perRevision turns; each named read starts another.
  const texts = [];
  for (let i = 0; i < FOLLOW_UPS.perRevision; i++) {
    const before = f.turnsOf('alpha').length;
    texts.push(
      await f.during('alpha', async (/** @type {any} */ c) => {
        const t = await hostRead(f, { pictures: ['chart.png'] });
        replies(f, 1);
        c.text('Asked.');
        return t;
      }),
    );
    await turnsUpTo(f, before + 2);
  }
  assert.match(texts.at(-1) ?? '', /Postbox starts no turn for these, as it started \d+ for revision 1 of this review already/);
});
