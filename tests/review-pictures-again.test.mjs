// #2581, round 13: read_message’s pictures gives the named pictures of a review again, whatever its reader had, so
// an agent that lost one (as to a compaction) can look at it again. A plain reread still gives none it had, and
// neither starts a turn or writes an ask. A name the review hasn’t is refused, saying which it has.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { recordPatch } from '../server/review-picture-record.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

const textOf = (/** @type {any} */ out) => out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');
const figures = { 'chart.png': png(40, 30), 'b.png': png(30, 20, 0, 0x40) };
// Read so this spec runs on a tree from before ASKS was exported, and fails there by what it does.
const ASKS = (await import('../server/review-picture-asks.mjs').catch(() => ({}))).ASKS ?? 20;

test('#2581 a reread with pictures gives them again, though its reader had them; a plain reread gives none', async () => {
  const f = await room(figures);
  const turns = f.turnsOf('beta').length;
  const [plain, again] = await f.during('beta', async (/** @type {any} */ c) => [
    await f.mcp(c, f.sb, 'read_message', { id: 'viz' }),
    await f.mcp(c, f.sb, 'read_message', { id: 'viz', pictures: ['chart.png'] }),
  ]);
  assert.equal(imageParts(plain).length, 0, 'a plain reread gives none');
  assert.match(textOf(plain), /If you no longer have one, read_message \{ id: "it_\w+", pictures: \["chart\.png"\] \} gives it again\./);
  assert.equal(imageParts(again).length, 1, 'the named one');
  assert.match(textOf(again), /chart\.png/);
  assert.equal(f.turnsOf('beta').length, turns + 1, 'no turn but the one that read');
  const rec = f.rt.store.pending.session(f.sb.id).reviewPictures?.[f.item().id];
  assert.equal(rec?.ask, undefined, 'and no ask');
});

test('#2581 with ASKS open asks already, a reread with pictures gives them, starts no turn and owes nothing', async () => {
  const f = await room(figures);
  const { rt, sb } = f;
  for (let i = 1; i <= ASKS; i++)
    rt.sessions.update(sb.id, (/** @type {any} */ s) =>
      recordPatch(s, `it_open_${i}`, 1, 'mock@', (r) => ({ ...r, ask: { names: ['x.png'], wakes: 0, at: i } })),
    );
  const open = () =>
    Object.entries(rt.store.pending.session(sb.id).reviewPictures ?? {})
      .filter(([, r]) => /** @type {any} */ (r).ask?.names?.length)
      .map(([id]) => id)
      .sort();
  const before = open();
  assert.equal(before.length, ASKS);
  const turns = f.turnsOf('beta').length;
  const again = await f.during('beta', (/** @type {any} */ c) => f.mcp(c, sb, 'read_message', { id: 'viz', pictures: ['chart.png'] }));
  await sleep(50);
  await f.idle();
  assert.equal(imageParts(again).length, 1, 'the named one');
  assert.equal(f.turnsOf('beta').length, turns + 1, 'no turn but the one that read');
  assert.equal(rt.store.pending.session(sb.id).reviewPictures?.[f.item().id]?.ask, undefined, 'it owes nothing');
  assert.deepEqual(open(), before, 'and no ask lapsed for it');
  const lapsed = rt.delivery.inbox(sb.id).filter((/** @type {any} */ e) => /let your oldest asks for review pictures lapse/.test(e.text ?? ''));
  assert.deepEqual(lapsed, [], 'nor was beta told of one');
});

test('#2581 pictures naming one the review hasn’t is refused, and a bad value says what it takes', async () => {
  const f = await room(figures);
  const [unknown, bad] = await f.during('beta', async (/** @type {any} */ c) => [
    await f.mcp(c, f.sb, 'read_message', { id: 'viz', pictures: ['nope.png'] }),
    await f.mcp(c, f.sb, 'read_message', { id: 'viz', pictures: 'chart.png' }),
  ]);
  assert.equal(imageParts(unknown).length, 0);
  assert.match(textOf(unknown), /Revision 1 of this review has no picture named “nope\.png”, so this read gives none\. Its pictures are: chart\.png, b\.png\./);
  assert.match(textOf(bad), /pictures takes the names of a review’s pictures, such as \["chart\.png"\]/);
});

test('#2581 an author may name its own review’s pictures, which a plain read of its own review doesn’t give', async () => {
  const f = await room(figures);
  const out = await f.during('alpha', (/** @type {any} */ c) => f.mcp(c, f.sa, 'read_message', { id: 'viz', pictures: ['b.png'] }));
  assert.equal(imageParts(out).length, 1);
});

test('#2581 read_message’s schema offers pictures, as a list of names', () => {
  const read = TOOL_DEFS.find((t) => t.name === 'read_message');
  assert.equal(read?.inputSchema.properties.pictures?.type, 'array');
  assert.match(read?.inputSchema.properties.pictures?.description ?? '', /give again/);
});
