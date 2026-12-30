// Guards of the no-card Read of a held copy that no other test holds (#2731; designs/architecture/permissions.md,
// “A Read of a review picture’s copy needs no card”).

import assert from 'node:assert/strict';
import { rename, symlink } from 'node:fs/promises';
import { test } from 'node:test';
import { grantedRead, mayOpen } from '../server/review-picture-grants.mjs';
import { room } from './review-pictures-room.mjs';

const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30"/></svg>');
const textOf = (/** @type {any} */ out) => out.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n');

test('#2731 a link at a held copy’s path that leads back to the copy itself isn’t read without a card', async () => {
  const f = await room({ 'plan.svg': SVG }, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    const turn = f.rt.turns.get(f.sa.id);
    const path = /- plan\.svg: (\S+)/.exec(textOf(await f.mcp(c, f.sa, 'read_message', { id: 'viz' })))?.[1] ?? '';
    assert.equal(grantedRead(turn, 'Read', { file_path: path }), true);
    await rename(path, `${path}.moved`);
    await symlink(`${path}.moved`, path);
    assert.equal(grantedRead(turn, 'Read', { file_path: path }), false, 'the path is a link now, whatever it leads to');
    c.text('Read.');
  });
});

test('#2731 a turn may open a copy only as the file it was let open, not another at its path', () => {
  const turn = { pictureReads: new Map([['/copies/a.svg', '1:2']]) };
  assert.equal(mayOpen(turn, { path: '/copies/a.svg', copy: { dev: 1, ino: 2 } }), true);
  assert.equal(mayOpen(turn, { path: '/copies/a.svg', copy: { dev: 1, ino: 3 } }), false);
});

test('#2731 a turn of two reviews keeps each one’s files to open apart', async () => {
  const other = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10"/></svg>');
  /** @type {Record<string, any>} */
  let records = {};
  // With its records forgotten, beta’s next turn carries both reviews’ pictures at once.
  const f = await room({ 'a.svg': SVG, 'b.svg': other }, undefined, { perReview: 1 });
  f.rt.sessions.update(f.sb.id, () => ({ reviewPictures: {} }));
  await f.during('beta', async (/** @type {any} */ c) => {
    records = structuredClone(f.rt.store.pending.session(f.sb.id).reviewPictures);
    c.text('Seen.');
  });
  const opensOf = (/** @type {string} */ block) => {
    const it = f.rt.store.items(f.t.id).find((/** @type {any} */ i) => i.block?.id === block);
    return (records[it.id]?.held ?? []).flatMap((/** @type {any} */ h) => h.opens ?? []);
  };
  assert.deepEqual([opensOf('viz'), opensOf('viz-2')], [['a.svg'], ['b.svg']]);
});

test('#2731 a turn that notes a review twice keeps the file to open it noted first', async () => {
  const { withTurnPictures } = await import('../server/review-pictures.mjs');
  const { sized } = await import('./review-pictures-room.mjs');
  // Two pictures of 1.5 MB don’t fit one batch, so a second batch of the same turn carries the second; the SVG is
  // named, with its file, in the first alone.
  const f = await room({ 'a.png': sized(1_500_000), 'b.png': sized(1_500_000, 0x40), 'plan.svg': SVG });
  f.rt.sessions.update(f.sb.id, () => ({ reviewPictures: {} }));
  const turn = { id: 'tn_twice', threadId: f.t.id };
  const adapter = { capabilities: { promptImages: 'parts', images: true } };
  const note = () =>
    withTurnPictures(f.rt, f.rt.s.sessions[f.sb.id], turn, { kind: 'user', text: 'Go.' }, { pathOf: () => null, readFiles: [] }, { adapter, hostId: null });
  // The turn is its session’s running one, so its second batch counts what its first holds.
  f.rt.turns.set(f.sb.id, turn);
  try {
    await note();
    await note();
  } finally {
    f.rt.turns.delete(f.sb.id);
  }
  const held = f.rt.store.pending.session(f.sb.id).reviewPictures[f.item().id].held.find((/** @type {any} */ h) => h.turn === 'tn_twice');
  assert.deepEqual([held.carried, held.opens], [['a.png', 'b.png'], ['plan.svg']]);
});
