// #2581, round 13: the line under a review reads the pictures flag of the verdict that stands (e.given), not of the
// reviewer’s latest entry (e.latest): a comment after an approval, on the same revision, keeps the approval’s note.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewersOf } from '../shared/review-states.mjs';
import { room } from './review-pictures-room.mjs';

test('#2581 a reviewer approves without the pictures, then comments on the same revision: the line keeps the note', async () => {
  // gamma shows it; alpha isn’t asked, so no turn of its carries the pictures.
  const f = await room(undefined, undefined, { author: 'gamma' });
  const say = (/** @type {any} */ args) =>
    f.during('alpha', async (/** @type {any} */ c) => {
      const out = await f.mcp(c, f.sa, 'review_block', { blockId: 'viz', ...args });
      assert.equal(out.result.isError, false, out.result.content[0].text);
      c.text('Said.');
    });
  await say({ verdict: 'approve' });
  await say({ comments: [{ line: 1, text: 'One more thought.' }] });
  const mine = (f.item().reviews ?? []).filter((/** @type {any} */ r) => r.handle === 'alpha');
  assert.deepEqual(
    mine.map((/** @type {any} */ r) => [r.verdict ?? null, r.pictures ?? null]),
    [
      ['approve', 'not-received'],
      [null, null],
    ],
    'the comment, the latest entry, records no flag',
  );
  const row = reviewersOf(f.item()).find((/** @type {any} */ r) => r.handle === 'alpha');
  assert.equal(row?.verdict, 'approve', 'the approval stands');
  assert.equal(row?.pictures, 'not-received', 'and its note with it');
});
