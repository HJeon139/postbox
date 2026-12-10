// A host turn’s kept replies (#439) and the store’s session.patch (#2083): the replies a host turn keeps for the
// daemon’s repeats are a list of up to KEPT_REPLIES, and a write of any other field of the turn, its offset every few
// seconds while it streams, its state, its stops, mustn’t carry that list again. Each did, so a working host turn wrote
// the whole list, about 44 KB, to the log with every offset.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { offsetAt } from '../server/remote/turns-start.mjs';
import { rig, running, settled, until } from './remote-turns-helpers.mjs';

/** The session events the store logs from now on, as the log writes them. @param {any} store */
function patches(store) {
  const seen = [];
  store.subscribe((ev) => ev.type.startsWith('session.') && seen.push({ type: ev.type, data: ev.data, bytes: Buffer.byteLength(JSON.stringify(ev.data)) }));
  return seen;
}

/** Makes `n` tool calls the session keeps the replies of, one after another. */
async function keepReplies(r, turn, n) {
  const repliesTo = (/** @type {string} */ id) => r.link.sent.filter((m) => m.type === 'reply' && m.id === id);
  for (let i = 0; i < n; i++) {
    const id = r.d.tool(turn, 'define_term', { term: `term-${i}`, definition: `A term defined for the test, number ${i}, with some words to give it weight.` });
    await until(() => repliesTo(id).length === 1, `reply ${i}`);
  }
}

test('#2083 a host turn’s offset write doesn’t carry its kept replies', async () => {
  const r = rig();
  const turn = await running(r);
  await keepReplies(r, turn, 40);
  const kept = JSON.stringify(r.se()).length;
  assert.ok(kept > 4000, `the session holds the kept replies (${kept} bytes)`);
  const rts = /** @type {any} */ (r.rt).remote;
  const live = rts.byTurn.get(turn);
  // Host output can advance while the fixture is keeping replies. Ask for a forward offset from wherever it reached.
  const next = live.offset + 1;
  const seen = patches(r.store);
  offsetAt(rts, live, turn, next, true);
  const offset = seen.filter((p) => p.data.patch?.remoteTurn?.offset === next);
  assert.equal(offset.length, 1, 'the offset was written once');
  assert.ok(offset[0].bytes < 1500, `the offset’s patch is ${offset[0].bytes} bytes, not the kept replies again`);
  r.d.end(turn);
  await settled(r);
});

test('#2083 a kept reply still answers the daemon’s repeat, once, after other writes to the turn', async () => {
  const r = rig();
  const turn = await running(r);
  const id = r.d.tool(turn, 'define_term', { term: 'repeat', definition: 'A term the daemon sends again.' });
  const repliesTo = () => r.link.sent.filter((m) => m.type === 'reply' && m.id === id);
  await until(() => repliesTo().length === 1, 'the reply');
  const rts = /** @type {any} */ (r.rt).remote;
  offsetAt(rts, rts.byTurn.get(turn), turn, 20_000, true);
  const applied = [];
  r.store.subscribe((ev) => ev.type === 'glossary' && applied.push(ev));
  r.link.hear({ type: 'tool', turn, id, name: 'define_term', args: { term: 'repeat', definition: 'A term the daemon sends again.' } });
  await until(() => repliesTo().length === 2, 'the repeat’s reply');
  assert.equal(repliesTo()[1].text, repliesTo()[0].text, 'the same answer');
  assert.equal(applied.length, 0, 'the repeat wasn’t applied again: no glossary write');
  r.d.end(turn);
  await settled(r);
});

test('#2083 replies a Postbox from before kept in the turn still answer repeats, and move out at the next kept reply', async () => {
  const r = rig();
  const turn = await running(r);
  const se = r.se();
  const old = { turn, id: 'call_before', ok: true, text: 'Kept by the Postbox before.' };
  r.rt.sessions.update(se.id, { remoteTurn: { ...se.remoteTurn, replies: [old] } });
  const repliesTo = (/** @type {string} */ id) => r.link.sent.filter((m) => m.type === 'reply' && m.id === id);
  r.link.hear({ type: 'tool', turn, id: old.id, name: 'define_term', args: { term: 'before', definition: 'Not applied again.' } });
  await until(() => repliesTo(old.id).length === 1, 'the repeat’s reply');
  assert.equal(repliesTo(old.id)[0].text, old.text, 'answered from the turn’s list');
  const id = r.d.tool(turn, 'define_term', { term: 'after', definition: 'A term kept after the move.' });
  await until(() => repliesTo(id).length === 1, 'the new reply');
  assert.deepEqual(
    r.se().remoteReplies.map((x) => x.id),
    [old.id, id],
  );
  assert.equal(r.se().remoteTurn.replies, undefined, 'the turn no longer holds the list');
  r.d.end(turn);
  await settled(r);
});

test('#2083 replies a Postbox from before kept in the turn move out at the session’s next host turn, and still answer repeats', async () => {
  const r = rig();
  const turn = await running(r);
  const se = r.se();
  const old = { turn, id: 'call_before', ok: true, text: 'Kept by the Postbox before.' };
  r.rt.sessions.update(se.id, { remoteTurn: { ...se.remoteTurn, replies: [old] } });
  r.d.end(turn);
  await settled(r);
  assert.deepEqual(r.se().remoteTurn.replies, [old], 'the ended turn still holds the list');
  const next = await running(r, 'again');
  assert.deepEqual(r.se().remoteReplies, [old], 'the session holds the list');
  assert.equal(r.se().remoteTurn.replies, undefined, 'the new turn doesn’t');
  const applied = [];
  r.store.subscribe((ev) => ev.type === 'glossary' && applied.push(ev));
  const repliesTo = () => r.link.sent.filter((m) => m.type === 'reply' && m.id === old.id);
  r.link.hear({ type: 'tool', turn, id: old.id, name: 'define_term', args: { term: 'before', definition: 'Not applied again.' } });
  await until(() => repliesTo().length === 1, 'the repeat’s reply');
  assert.equal(repliesTo()[0].text, old.text, 'answered from the kept reply');
  assert.equal(applied.length, 0, 'the repeat wasn’t applied again: no glossary write');
  r.d.end(next);
  await settled(r);
});

test('#2083 a kept reply logs only itself, not the list it joins', async () => {
  const r = rig();
  const turn = await running(r);
  await keepReplies(r, turn, 40);
  const seen = patches(r.store);
  await keepReplies(r, turn, 1);
  const kept = seen.filter((p) => p.type === 'session.reply');
  assert.equal(kept.length, 1, 'one reply event');
  assert.ok(kept[0].bytes < 600, `the reply’s event is ${kept[0].bytes} bytes`);
  assert.ok(!seen.some((p) => p.data.patch && Object.hasOwn(p.data.patch, 'remoteReplies')), 'no patch carries the list');
  assert.equal(r.se().remoteReplies.length, 41, 'the session holds all 41');
  r.d.end(turn);
  await settled(r);
});
