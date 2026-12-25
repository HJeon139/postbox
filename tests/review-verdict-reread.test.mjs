// A reviewer on a host whose read can’t carry a picture asks for it again by name (read_message’s pictures), and it’s
// due again with its next turn. That doesn’t undo its having had it: a verdict in the turn that asked records what it
// had, not not-received (#2731; designs/architecture/review-pictures.md, “The record”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onTool } from '../server/remote/turns-tools.mjs';
import { png } from './png.mjs';
import { ask, names, replies, roomOf, turnsUpTo } from './review-pictures-asks-room.mjs';
import { room } from './review-pictures-room.mjs';

let calls = 0;
/** A read_message from a host turn of se’s (alpha’s unless given), with these arguments, as onTool answers it: its text. @param {any} f @param {any} [args] @param {any} [se] */
async function hostRead(f, args = {}, se = f.sa) {
  /** @type {any} */
  let wire;
  const rt = { ...f.rt.turns.get(se.id), remote: { hostId: 'h1' } };
  const link = { send: (/** @type {any} */ m) => (wire = m) && true };
  const rts = { rt: f.rt, needed: new Map([['h1', { link }]]), applying: new Set(), byTurn: new Map([['ht', { sessionId: se.id, rt }]]) };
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

test('#2731 a verdict after a named re-read still records received for a picture that had come as an image', async () => {
  // A backend that takes a turn’s pictures as images, on a host whose daemon carries none in a tool’s answer.
  const f = await room({ 'chart.png': png(40, 30) }, { promptImages: 'parts', images: true });
  assert.deepEqual(f.rt.store.pending.session(f.sb.id).reviewPictures[f.item().id].names, ['chart.png'], 'beta’s first turn carried it');
  await f.during('beta', async (/** @type {any} */ c) => {
    const text = await hostRead(f, { pictures: ['chart.png'] }, f.sb);
    assert.match(text, /Postbox sends these with your next turn’s message/);
    const out = await f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    f.adapter.queue('beta', async (/** @type {any} */ c2) => c2.text('Figures received.'));
    c.text('Approved.');
  });
  await f.idle();
  assert.equal((f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1).pictures, 'received');
  assert.deepEqual(names(f.turnsOf('beta').at(-1)), ['chart.png'], 'and the next turn carried it again');
});

test('#2731 what a reviewer had stays had through a second ask for another picture', async () => {
  const f = await roomOf({ 'chart.png': png(40, 30), 'b.png': png(30, 20) });
  await f.during('alpha', async (/** @type {any} */ c) => {
    await hostRead(f);
    replies(f, 1);
    c.text('Read it.');
  });
  await turnsUpTo(f, 3);
  await f.during('alpha', async (/** @type {any} */ c) => {
    await hostRead(f, { pictures: ['chart.png'] });
    await hostRead(f, { pictures: ['b.png'] });
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    replies(f, 1);
    c.text('Approved.');
  });
  assert.equal(entryOf(f).pictures, 'files-given');
  assert.deepEqual(recordOf(f).before, { filed: ['chart.png', 'b.png'] });
  await f.idle();
});

test('#2731 a verdict after a named re-read records received for an image the turn that asked had carried', async () => {
  // beta’s first turn carries chart.png as an image; in it, its hosted read asks for it again, and it approves.
  const f = await room(
    { 'chart.png': png(40, 30) },
    { promptImages: 'parts', images: true },
    {
      before: (adapter, { rt, sb }) =>
        adapter.queue('beta', async (/** @type {any} */ c) => {
          await hostRead({ rt }, { pictures: ['chart.png'] }, sb);
          const { handleMcp } = await import('../server/mcp.mjs');
          const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_block', arguments: { blockId: 'viz', verdict: 'approve' } } };
          const out = await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
          assert.equal(out.result.isError, false, out.result.content[0].text);
          adapter.queue('beta', async (/** @type {any} */ c2) => c2.text('Figures received.'));
          c.text('Approved.');
        }),
    },
  );
  await f.idle();
  assert.equal((f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1).pictures, 'received');
});

test('#2731 what another turn holds isn’t had by the turn that asks', async () => {
  const { hadBefore } = await import('../server/review-picture-record.mjs');
  const r = { revision: 1, scope: 's', names: [], held: [{ turn: 't1', carried: ['chart.png'] }] };
  assert.deepEqual(hadBefore(r, ['chart.png'], { itemId: 'it_1', turn: { id: 't2' } }), {}, 'another turn’s batch may never have reached the agent');
  assert.deepEqual(hadBefore(r, ['chart.png'], { itemId: 'it_1', turn: { id: 't1' } }), { before: { names: ['chart.png'] } });
  assert.deepEqual(hadBefore(r, ['chart.png'], { itemId: 'it_1' }), {}, 'nor is anything held, for an ask outside a turn');
});

test('#2731 a picture its turn named as unchanged, asked for again by name, still comes with the next turn', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  // beta had chart.png at revision 1. Revision 2 keeps it and adds new.png, so beta’s turn for it names chart.png as
  // unchanged; in that turn its hosted read asks for chart.png again.
  const f = await room({ 'chart.png': png(40, 30) }, { promptImages: 'parts', images: true });
  await writeFile(join(f.root, 'work', 'figs', 'new.png'), png(30, 20));
  f.adapter.queue('beta', async (/** @type {any} */ c) => {
    const text = await hostRead(f, { pictures: ['chart.png'] }, f.sb);
    assert.match(text, /Postbox sends these with your next turn’s message, which starts once this turn ends: chart\.png\./);
    f.adapter.queue('beta', async (/** @type {any} */ c2) => c2.text('Figures received.'));
    c.text('Asked.');
  });
  const updated = await f.edit('![chart.png](figs/chart.png)\n![new.png](figs/new.png)', ['chart.png', 'new.png']);
  assert.equal(updated.result.isError, false, updated.result.content[0].text);
  await f.idle();
  const turns = f.turnsOf('beta');
  assert.deepEqual(
    turns.at(-2).message.pictures.taken[0].earlier?.map((/** @type {any} */ e) => e.name),
    ['chart.png'],
    'the turn that asked had named it unchanged',
  );
  assert.deepEqual(names(turns.at(-1)), ['chart.png'], 'and the turn after carries it');
});
