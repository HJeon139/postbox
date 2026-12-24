// Whether a reviewer had received a review’s pictures goes with its verdict (#2581’s second half, the owner’s decision of
// 24 December 2026): `received` when its session had every picture of the revision it judged, `not-received` when it
// lacked any, `none` for a review with none. It never refuses or holds the verdict. The author hears which, and the
// page’s line under the review says when one was given without them (tests/browser/review-verdict-pictures.spec.mjs).

import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { handleMcp } from '../server/mcp.mjs';
import { reviewersOf } from '../shared/review-states.mjs';
import { png } from './png.mjs';
import { room, sized } from './review-pictures-room.mjs';

/** beta’s review_block in the turn that runs it. @param {any} rt @param {any} sb @param {any} c @param {any} args */
async function review(rt, sb, c, args) {
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_block', arguments: { blockId: 'viz', ...args } } };
  const out = await handleMcp(rt, sb.id, call, new URL(c.mcpUrl).searchParams.get('turn'));
  assert.equal(out.result.isError, false, out.result.content[0].text);
  return out;
}

/** beta’s entries on the review, newest last. @param {any} f */
const entriesOf = (f) => (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'beta');

/** What alpha, the author, reads of beta’s review: the event its inbox got, as its turn would. @param {any} f */
function authorReads(f) {
  const e = f.rt.delivery
    .inbox(f.sa.id)
    .filter((/** @type {any} */ x) => x.source === 'review')
    .at(-1);
  return formatMessage(e.message);
}

/** A room whose first turn of beta’s, the one that carries the pictures, runs `step`. @param {any} figures @param {(r: any) => Promise<void>} step */
const roomWith = (figures, step) =>
  room(figures, undefined, {
    before: (adapter, { rt, sb }) =>
      adapter.queue('beta', async (/** @type {any} */ c) => {
        await step({ rt, sb, c });
        c.text('Done.');
      }),
  });

test('a verdict in the turn that carried the pictures records received, and its author hears so', async () => {
  const f = await roomWith(undefined, ({ rt, sb, c }) => review(rt, sb, c, { verdict: 'approve' }));
  const [entry] = entriesOf(f);
  assert.equal(entry.verdict, 'approve');
  assert.equal(entry.pictures, 'received');
  assert.equal(reviewersOf(f.item()).find((/** @type {any} */ r) => r.handle === 'beta')?.pictures, 'received');
  assert.match(authorReads(f), /@beta approved having received the pictures of revision 1\./);
});

test('a verdict at revision 2 from a reviewer that received a changed picture only at revision 1 records not-received, and stands', async () => {
  const f = await room({ 'chart.png': png(40, 30), 'b.png': png(30, 20) });
  const rec = f.rt.store.pending.session(f.sb.id).reviewPictures?.[f.item().id];
  assert.equal(rec?.revision, 1, 'beta’s first turn got revision 1’s pictures');
  assert.deepEqual([...rec.names].sort(), ['b.png', 'chart.png']);
  // In a later turn, which carries nothing (it has them), the author revises the review with b.png changed, and beta
  // approves revision 2 before any turn carried it. chart.png, unchanged, it had (the owner’s changed-only rule).
  await writeFile(join(f.root, 'work', 'figs', 'b.png'), png(30, 20, 0, 0x30));
  await f.during('beta', async (/** @type {any} */ c) => {
    await f.edit('revision 2 ![chart](figs/chart.png) ![b](figs/b.png)', ['chart.png', 'b.png']);
    assert.equal(f.item().revision, 2);
    await review(f.rt, f.sb, c, { verdict: 'approve', revision: 2 });
    c.text('Approved.');
  });
  const entry = entriesOf(f).at(-1);
  assert.equal(entry.revision, 2);
  assert.equal(entry.verdict, 'approve', 'the verdict is kept: the flag never refuses one');
  assert.equal(entry.pictures, 'not-received');
  assert.equal(reviewersOf(f.item()).find((/** @type {any} */ r) => r.handle === 'beta')?.verdict, 'approve', 'and it stands');
  assert.match(authorReads(f), /@beta approved without having received the pictures of revision 2, so it may not have looked at them\./);
});

test('a reviewer that received one picture of two, the other left for room, records not-received', async () => {
  // Each just over half of a turn’s bytes (REVIEW_PICTURES.bytes): its first turn carries one, and leaves the other.
  const big = 1.4 * 1024 * 1024;
  const f = await roomWith({ 'a.png': sized(big, 0x40), 'b.png': sized(big, 0xc0) }, ({ rt, sb, c }) =>
    review(rt, sb, c, { verdict: 'request_changes', comments: [{ line: 1, text: 'Too dark.' }] }),
  );
  const given = (f.asked().message.pictures?.given ?? []).map((/** @type {any} */ p) => p.name);
  assert.equal(given.length, 1, `its first turn carried one: ${given}`);
  const [entry] = entriesOf(f);
  assert.equal(entry.verdict, 'request_changes');
  assert.equal(entry.pictures, 'not-received');
  assert.match(authorReads(f), /@beta asked for changes without having received the pictures of revision 1/);
});

/** gamma shows the review, which requires beta; alpha isn’t asked, so no turn of its carries the pictures. Its verdict, with a read first or not. @param {boolean} read */
async function readerVerdict(read) {
  const f = await room(undefined, undefined, { author: 'gamma' });
  await f.during('alpha', async (/** @type {any} */ c) => {
    if (read) await f.mcp(c, f.sa, 'read_message', { id: 'viz' });
    const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    assert.equal(out.result.isError, false, out.result.content[0].text);
    c.text('Approved.');
  });
  return (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'alpha').at(-1);
}

test('a verdict from a reader no turn carried them to records received after a read gave them in its turn, and not-received without', async () => {
  assert.equal((await readerVerdict(false)).pictures, 'not-received', 'without the read');
  assert.equal((await readerVerdict(true)).pictures, 'received', 'with it');
});

/** An MP4’s start, which a review takes as a video (review-pictures-guards.test.mjs). @param {string} type @param {Buffer[]} parts */
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const mp4 = Buffer.concat([box('ftyp', Buffer.from('isom'), Buffer.from([0, 0, 2, 0]), Buffer.from('isommp41')), box('mdat', Buffer.alloc(64))]);

test('a review’s video isn’t one of its pictures: a reviewer that received the picture records received', async () => {
  const f = await roomWith({ 'chart.png': png(40, 30), 'clip.mp4': mp4 }, ({ rt, sb, c }) => review(rt, sb, c, { verdict: 'approve' }));
  assert.deepEqual(
    f.item().files.map((/** @type {any} */ x) => x.type),
    ['image/png', 'video/mp4'],
  );
  assert.equal(entriesOf(f)[0].pictures, 'received');
});

test('a verdict on a revision with no pictures records none, and its author hears nothing of pictures', async () => {
  const f = await room();
  await f.during('beta', async (/** @type {any} */ c) => {
    await f.edit('revision 2, no pictures', []);
    await review(f.rt, f.sb, c, { verdict: 'approve', revision: 2 });
    c.text('Approved.');
  });
  const entry = entriesOf(f).at(-1);
  assert.equal(entry.revision, 2);
  assert.equal(entry.pictures, 'none');
  assert.doesNotMatch(authorReads(f), /pictures of revision/);
});

test('comments with no verdict record nothing of pictures', async () => {
  const f = await roomWith(undefined, ({ rt, sb, c }) => review(rt, sb, c, { comments: [{ line: 1, text: 'A thought.' }] }));
  const [entry] = entriesOf(f);
  assert.equal(entry.verdict, undefined);
  assert.equal('pictures' in entry, false);
  assert.doesNotMatch(authorReads(f), /pictures of revision/);
});

test('the author can’t give a verdict on its own review, so it records nothing', async () => {
  const f = await room();
  const out = await f.during('alpha', async (/** @type {any} */ c) => {
    const r = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', verdict: 'approve' });
    c.text('Tried.');
    return r;
  });
  assert.equal(out.result.isError, true);
  assert.match(out.result.content[0].text, /your own review block/);
  assert.equal(
    (f.item().reviews ?? []).some((/** @type {any} */ r) => r.handle === 'alpha'),
    false,
  );
});
