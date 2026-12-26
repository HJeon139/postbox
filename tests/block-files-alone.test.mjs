// #2746: update_block { block: { id, files } } for a review was refused as “Only a review block carries files”, since
// the update had no type and the check judged by it. An update that names a review by its id alone, with its files,
// now makes a revision that keeps the review’s text and replaces its files, locally, from a host, and through a host’s
// daemon; a block that isn’t a review is still refused.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { inlineReviewFiles } from '../server/remote/host/broker-files.mjs';
import { misplacedBlockArgs } from '../shared/block-args.mjs';
import { updateKind } from '../shared/block-updates.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import * as arrange from './arrange.mjs';
import { check } from './json-schema-subset.mjs';
import { connectShim, makeBroker, makeHome, until } from './remote-broker-fixtures.mjs';
import { copiesIn, fromHost, png, reviewBlock, setup } from './review-files-fixture.mjs';

const FIGS = [{ path: 'figs/today.png' }];
const CHOICE = { id: 'q', type: 'choice', version: 1, fallback: 'Pick', options: [{ id: 'a', label: 'A' }] };

/** The fixture, with figs/today.png in the agent’s folder and a review “fig” shown without files. */
async function shownWithout() {
  const f = await setup();
  await writeFile(join(f.folder, 'figs/today.png'), png(4, 3));
  const r = await f.call('show_block', reviewBlock('fig'));
  assert.equal(r.isError, false, r.text);
  return f;
}

test('#2746 update_block with a review’s id and files alone revises it with them, keeping its text', async () => {
  const f = await shownWithout();
  const { block: was, revision = 1 } = structuredClone(f.review('fig'));
  const r = await f.call('update_block', { block: { id: 'fig', files: FIGS } });
  assert.equal(r.isError, false, r.text);
  const after = f.review('fig');
  assert.deepEqual(
    after.files.map((/** @type {{ name: string }} */ x) => x.name),
    ['today.png'],
  );
  assert.equal(after.block.content, was.content);
  assert.equal(after.block.format, 'markdown');
  assert.equal(after.revision, revision + 1, 'a new revision, so the person is asked again');
});

test('#2746 files alone over a recorded outcome ask again as a whole update does, without the old outcome', async () => {
  const f = await shownWithout();
  const it = f.review('fig');
  arrange.setItem(f.rt, f.t.id, it.id, { answered: true, answer: { action: 'submit', values: { verdict: 'approve' }, read: true, revision: 1 } });
  const filed = await f.call('update_block', { block: { id: 'fig', outcome: 'Filed as #105' } });
  assert.equal(filed.isError, false, filed.text);
  assert.equal(f.review('fig').block.outcome, 'Filed as #105');
  const r = await f.call('update_block', { block: { id: 'fig', files: FIGS } });
  assert.equal(r.isError, false, r.text);
  const after = f.review('fig');
  assert.equal(after.revision, 2);
  assert.equal(after.answered, false, 'the person is asked again');
  assert.equal(after.block.outcome, undefined, 'the outcome was of the answer to revision 1');
  assert.match(r.text, /at the newest point/, 'it moves to the newest point, as a block that asks does');
});

test('#2746 a file skipped on an update of files alone keeps its place where the review’s text names it', async () => {
  const f = await setup();
  const shown = await f.call('show_block', reviewBlock('fig', undefined, 'See ![Gone](figs/gone.png)'));
  assert.equal(shown.isError, false, shown.text);
  const r = await f.call('update_block', { block: { id: 'fig', files: [{ path: 'figs/gone.png' }] } });
  assert.equal(r.isError, false, r.text);
  assert.match(r.text, /Skipped “gone.png”/);
  assert.deepEqual(
    f.review('fig').skipped.map((/** @type {{ name: string, ref: string | null }} */ x) => [x.name, x.ref]),
    [['gone.png', 'figs/gone.png']],
  );
});

test('#2746 with type and version beside them it’s the same, and an empty list clears the files', async () => {
  const f = await shownWithout();
  const r = await f.call('update_block', { block: { id: 'fig', type: 'review', version: 1, files: FIGS } });
  assert.equal(r.isError, false, r.text);
  assert.equal(f.review('fig').files.length, 1);
  const cleared = await f.call('update_block', { block: { id: 'fig', files: [] } });
  assert.equal(cleared.isError, false, cleared.text);
  assert.deepEqual(f.review('fig').files, []);
});

test('#2746 a host’s update of a review’s files alone, read by its daemon, revises it too', async () => {
  const f = await shownWithout();
  const read = await inlineReviewFiles(f.folder, { block: { id: 'fig', files: FIGS } });
  assert.equal(read.ok, true, JSON.stringify(read));
  const reply = await fromHost(f, 'update_block', /** @type {any} */ (read).args);
  assert.equal(reply.ok, true, reply.text);
  assert.equal(f.review('fig').files.length, 1);
});

test('#2746 a host’s daemon sends an update of a review’s files alone on to Postbox, which knows the block', async () => {
  const h = makeHome();
  try {
    h.turn('t1');
    writeFileSync(join(h.work, 'a.png'), png(4, 3));
    const k = makeBroker(h);
    const s = connectShim(k.b, 't1');
    await s.next('welcome');
    const got = s.call('c1', 'update_block', { block: { id: 'fig', files: [{ path: 'a.png' }] } });
    await until(() => k.sent.some((m) => m.id === 'c1'), 'c1 sent to Postbox', 10_000);
    await k.post('reply', { turn: 't1', id: 'c1', ok: true, text: 'Updated.' });
    assert.equal((await got).text, 'Updated.');
    assert.deepEqual(Object.keys(k.sent[0].args.block), ['id', 'files']);
    assert.equal(k.sent[0].args.block.files[0].name, 'a.png');
    // A show_block names no block it could take a type from, so one without a type is still refused there.
    const show = await s.call('c2', 'show_block', { block: { id: 'x', files: [{ path: 'a.png' }] } });
    assert.equal(show.ok, false);
    assert.equal(k.sent.length, 1);
  } finally {
    await h.done();
  }
});

test('#2746 a block that isn’t a review is still refused files by its id alone, and keeps what it had', async () => {
  const f = await shownWithout();
  assert.equal((await f.call('show_block', { block: CHOICE })).isError, false);
  const before = structuredClone(f.review('q').block);
  for (const block of [
    { id: 'q', files: FIGS },
    { id: 'q', type: 'choice', version: 1, files: FIGS },
  ]) {
    const r = await f.call('update_block', { block });
    assert.equal(r.isError, true, r.text);
    assert.match(r.text, /Only a review block carries files/);
  }
  // Naming it a review doesn’t make it one: files alone are for a review, and q is a choice.
  const typed = await f.call('update_block', { block: { id: 'q', type: 'review', version: 1, files: FIGS } });
  assert.equal(typed.isError, true, typed.text);
  assert.match(typed.text, /files is for a review; q is a choice/);
  assert.deepEqual(f.review('q').block, before);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2746 a review’s id with another type and files is refused, and so is one no block has', async () => {
  const f = await shownWithout();
  const before = structuredClone(f.review('fig'));
  const choice = await f.call('update_block', { block: { id: 'fig', type: 'choice', version: 1, files: FIGS } });
  assert.equal(choice.isError, true, choice.text);
  assert.match(choice.text, /Only a review block carries files/);
  const none = await f.call('update_block', { block: { id: 'nope', files: FIGS } });
  assert.equal(none.isError, true, none.text);
  assert.match(none.text, /There’s no block with id nope to update/);
  // A type that isn’t a review’s is refused files whether or not a block has the id.
  const typedNone = await f.call('update_block', { block: { id: 'nope', type: 'choice', version: 1, files: FIGS } });
  assert.equal(typedNone.isError, true, typedNone.text);
  assert.match(typedNone.text, /Only a review block carries files/);
  assert.deepEqual(f.review('fig'), before);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2746 show_block with files and no type is still refused, and a whole update without one is still invalid', async () => {
  const f = await shownWithout();
  const shown = await f.call('show_block', { block: { id: 'x', files: FIGS } });
  assert.equal(shown.isError, true, shown.text);
  assert.match(shown.text, /Only a review block carries files/);
  const whole = await f.call('update_block', { block: { id: 'fig', content: 'New.', files: FIGS } });
  assert.equal(whole.isError, true, whole.text);
  assert.match(whole.text, /The update was invalid and wasn’t applied/);
  assert.equal(f.review('fig').files?.length ?? 0, 0);
  assert.deepEqual(await copiesIn(f), []);
});

test('#2746 updateKind names an update of a review’s files alone, and nothing else as one', () => {
  assert.equal(updateKind({ id: 'fig', files: [] }), 'files');
  assert.equal(updateKind({ id: 'fig', type: 'review', version: 1, files: FIGS }), 'files');
  assert.equal(updateKind({ id: 'fig', files: FIGS, content: 'x' }), 'block');
  assert.equal(updateKind({ id: 'fig', files: FIGS, threads: [] }), 'block');
  assert.equal(updateKind({ id: 'fig', files: FIGS, outcome: 'Done.' }), 'outcome');
  assert.equal(updateKind({ id: 'fig' }), 'block');
});

test('#2746 update_block’s published schema takes a review’s id and files alone, so a client that checks it sends the call', () => {
  const block = TOOL_DEFS.find((t) => t.name === 'update_block')?.inputSchema.properties.block;
  const shown = TOOL_DEFS.find((t) => t.name === 'show_block')?.inputSchema.properties.block;
  assert.deepEqual(check(block, { id: 'fig', files: FIGS }), []);
  assert.deepEqual(check(block, { id: 'fig', files: [] }), [], 'an empty list clears them');
  assert.deepEqual(check(block, { id: 'fig', type: 'review', version: 1, files: FIGS }), [], 'with type and version beside them');
  assert.notDeepEqual(check(block, { id: 'fig', files: [{ name: 'today.png' }] }), [], 'a file needs its path');
  const review = shown.anyOf.find((/** @type {any} */ s) => s.properties.type.enum[0] === 'review');
  const alone = block.anyOf.find((/** @type {any} */ s) => s.required.includes('files'));
  assert.deepEqual(alone.properties.files, review.properties.files, 'one schema of a review’s files, as show_block’s');
});

test('#2746 files beside the block are still refused, now that an update of files alone is in the schema', () => {
  assert.match(misplacedBlockArgs('update_block', { block: { id: 'fig' }, files: FIGS }) ?? '', /update_block has no top-level `files`/);
  assert.equal(misplacedBlockArgs('update_block', { block: { id: 'fig', files: FIGS } }), null);
});

/** The fixture with a review “fig” revised to the text B, with `previous: "A"` as the text before it, files as given. */
async function revisedToB(/** @type {any[] | undefined} */ files) {
  const f = await shownWithout();
  const b = reviewBlock('fig', files, 'B').block;
  const r = await f.call('update_block', { block: { ...b, previous: 'A' } });
  assert.equal(r.isError, false, r.text);
  assert.equal(f.review('fig').block.previous, 'A');
  return f;
}

test('#2746 files alone make a revision whose block is what a whole update with the same text and files stores', async () => {
  const alone = await revisedToB(undefined);
  const r = await alone.call('update_block', { block: { id: 'fig', files: FIGS } });
  assert.equal(r.isError, false, r.text);
  const whole = await revisedToB(undefined);
  const w = await whole.call('update_block', reviewBlock('fig', FIGS, 'B'));
  assert.equal(w.isError, false, w.text);
  assert.equal(alone.review('fig').revision, 3);
  assert.equal(whole.review('fig').revision, 3);
  // Revision 2’s text is B, so its previous, A, would show revision 2’s edits as revision 3’s.
  assert.equal(alone.review('fig').block.previous, undefined, 'the text before this revision is B, not A');
  assert.deepEqual(alone.review('fig').block, whole.review('fig').block);
});

test('#2746 files alone that change nothing keep the review in place, with its previous', async () => {
  const f = await revisedToB(FIGS);
  const r = await f.call('update_block', { block: { id: 'fig', files: FIGS } });
  assert.equal(r.isError, false, r.text);
  assert.equal(f.review('fig').revision, 2, 'no new revision');
  assert.equal(f.review('fig').block.previous, 'A');
});
