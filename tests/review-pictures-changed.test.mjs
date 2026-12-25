// #2581, round 13, the owner’s decision of 24 December 2026: “send only changed pictures and name the rest”. A text-only
// revision doesn’t send a reviewer a picture it already got, by its bytes’ hash; its turn names it as given at the
// earlier revision, with the read that gives it again, and a verdict on the new revision counts it as received. A
// changed picture is sent. One that came only as a file to open counts as files-given, as it did.

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { png } from './png.mjs';
import { imageParts, room } from './review-pictures-room.mjs';

const approve = (/** @type {any} */ f, /** @type {any} */ c) => f.mcp(c, f.sb, 'review_block', { blockId: 'viz', verdict: 'approve', revision: 2 });
const entry = (/** @type {any} */ f) => (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta').at(-1);

/** The room, then a text-only revision, then beta’s next turn, which runs step. @param {any} figures @param {any} [capabilities] */
async function revised(figures, capabilities, step = async (/** @type {any} */ _f, /** @type {any} */ _c) => {}, before = async (/** @type {any} */ _f) => {}) {
  const f = await room(figures, capabilities);
  await before(f);
  const updated = await f.during('alpha', (c) =>
    f.mcp(c, f.sa, 'update_block', {
      block: f.block(
        `${Object.keys(figures)
          .map((n) => `![${n}](figs/${n})`)
          .join('\n')}\nRevised words.`,
      ),
    }),
  );
  assert.equal(updated.result.isError, false, updated.result.content[0].text);
  assert.equal(f.item().revision, 2);
  const out = await f.during('beta', (c) => step(f, c));
  // The first of beta’s turns at revision 2 that has pictures to carry or name: the re-ask, or the turn above.
  const turn = f.turnsOf('beta').find((g) => g.message.pictures?.taken?.some((/** @type {any} */ t) => t.revision === 2)) ?? f.turnsOf('beta').at(-1);
  return { f, out, turn, text: formatMessage(turn.message, turn.ctx.pathOf) };
}

test('#2581 a text-only revision doesn’t send the same PNG again: its turn names it, and the approval records received', async () => {
  const { f, turn, text } = await revised({ 'chart.png': png(40, 30) }, undefined, async (f, c) => {
    const out = await approve(f, c);
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  assert.deepEqual(turn.message.pictures?.given ?? [], [], 'no picture sent again');
  assert.match(
    text,
    /Unchanged since you were given them, so not sent again: chart\.png \(given at revision 1\) of review it_\w+\. If you no longer have one, read_message \{ id: "it_\w+", pictures: \["chart\.png"\] \} gives it again\./,
  );
  assert.equal(entry(f).pictures, 'received', 'the unchanged picture counts as received');
  await f.during('beta');
  assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined, 'named once: a later turn says nothing of it again');
});

test('#2581 a changed picture is sent with the new revision, and an unchanged one beside it isn’t', async () => {
  const { turn } = await revised({ 'chart.png': png(40, 30), 'b.png': png(30, 20) }, undefined, undefined, (f) =>
    writeFile(join(f.root, 'work', 'figs', 'b.png'), png(30, 20, 0, 0x30)),
  );
  assert.deepEqual(
    turn.message.pictures.given.map((/** @type {any} */ p) => [p.name, p.revision]),
    [['b.png', 2]],
  );
  assert.deepEqual(
    turn.message.pictures.taken[0].earlier.map((/** @type {any} */ e) => e.name),
    ['chart.png'],
  );
});

test('#2581 after a text-only revision a plain read gives none, says how to ask, and pictures gives it', async () => {
  const { out } = await revised({ 'chart.png': png(40, 30) }, undefined, async (f, c) => {
    const plain = await f.mcp(c, f.sb, 'read_message', { id: 'viz' });
    const again = await f.mcp(c, f.sb, 'read_message', { id: 'viz', pictures: ['chart.png'] });
    c.text('Read.');
    return { plain, again };
  });
  assert.equal(imageParts(out.plain).length, 0);
  assert.match(out.plain.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n'), /pictures: \["chart\.png"\] \} gives it again/);
  assert.equal(imageParts(out.again).length, 1);
});

test('#2581 a picture that came only as a file to open, unchanged, still counts as files-given', async () => {
  const { f } = await revised({ 'chart.png': png(40, 30) }, { promptImages: 'files', images: false }, async (f, c) => {
    await approve(f, c);
    c.text('Approved.');
  });
  assert.equal(entry(f).pictures, 'files-given');
});

test('#2581 another backend’s conversation keeps none of them: after a switch, the picture goes again', async () => {
  const { turn } = await revised({ 'chart.png': png(40, 30) }, undefined, undefined, async (f) => {
    const rec = f.rt.store.pending.session(f.sb.id).reviewPictures[f.item().id];
    f.rt.sessions.update(f.sb.id, { reviewPictures: { [f.item().id]: { ...rec, scope: 'other@' } } });
  });
  assert.deepEqual(
    turn.message.pictures.given.map((/** @type {any} */ p) => p.name),
    ['chart.png'],
  );
  assert.equal(turn.message.pictures.taken[0].earlier, undefined, 'nor named as given before');
});

for (const [label, capabilities, flag] of /** @type {const} */ ([
  ['as an image', undefined, 'received'],
  ['as a file to open', { promptImages: 'files', images: false }, 'files-given'],
])) {
  test(`#2581 in the turn a text-only revision lands in, before any turn of it, the picture had ${label} is had: no read gives it, and the verdict says ${flag}`, async () => {
    const f = await room({ 'chart.png': png(40, 30) }, capabilities);
    const read = await f.during('beta', async (/** @type {any} */ c) => {
      await f.edit('![chart.png](figs/chart.png)\nRevised words.', ['chart.png']);
      assert.equal(f.item().revision, 2);
      const out = await f.mcp(c, f.sb, 'read_message', { id: 'viz' });
      const verdict = await approve(f, c);
      assert.equal(verdict.result.isError, false, verdict.result.content[0].text);
      c.text('Approved.');
      return out;
    });
    assert.equal(imageParts(read).length, 0, 'the read gives none');
    assert.doesNotMatch(read.result.content.map((/** @type {any} */ p) => p.text ?? '').join('\n'), /- chart\.png: \//, 'nor its path');
    assert.equal(entry(f).pictures, flag);
  });
}

test('#2581 an unchanged picture is named once: a later turn of a reviewer that still owes its word says nothing of it', async () => {
  const { f } = await revised({ 'chart.png': png(40, 30) });
  await f.during('beta');
  assert.equal(f.turnsOf('beta').at(-1).message.pictures, undefined);
});

test('#2581 a revision moves a reader’s record on, keeping what it had by hash, so an unchanged picture is had', async () => {
  // gamma shows it; alpha, not asked, reads it at revision 1, then again at revision 2, with no turn of its in between.
  const f = await room({ 'chart.png': png(40, 30) }, undefined, { author: 'gamma' });
  const read = () => f.during('alpha', (/** @type {any} */ c) => f.mcp(c, f.sa, 'read_message', { id: 'viz' }));
  assert.equal(imageParts(await read()).length, 1, 'revision 1 gives it');
  await f.edit('![chart.png](figs/chart.png)\nRevised words.', ['chart.png']);
  assert.equal(f.item().revision, 2);
  const rec = f.rt.store.pending.session(f.sa.id).reviewPictures[f.item().id];
  assert.equal(rec.revision, 2, 'moved on with the review');
  assert.deepEqual(Object.keys(rec.prior ?? {}), [f.item().files[0].sha256], 'keeping the hash it had');
  assert.equal(imageParts(await read()).length, 0, 'revision 2, unchanged, gives none');
});
