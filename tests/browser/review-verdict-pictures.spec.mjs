// An agent’s verdict given without the review’s pictures says so in the line under the review (#2581’s second half, the
// owner’s decision of 24 December 2026), and one given with them, or on a review with none, reads as before. The entry
// is the one review_block records (tests/review-verdict-pictures.test.mjs); this spec only sets which it says.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-verdict-pictures');
  const deliver = (/** @type {any} */ _se, /** @type {any} */ _m, /** @type {any} */ ctx) =>
    new Promise((end) => ctx.signal.addEventListener('abort', () => end(undefined), { once: true }));
  arrange.withAdapter(room.app.rt, { name: 'mock', deliver });
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('a verdict given without the pictures says so beside the reviewer’s name; one with them says nothing more', async ({ page }) => {
  const r = await room.open(page, 'Pictures', { content: '# The chart\n\nIt rises.', required: ['critic', 'perf', 'style'] });
  const line = r.block.locator('.rv-who');
  const { rt } = room.app;
  /** handle gives verdict, then its entry says `pictures`, as review_block would have kept it. */
  const said = async (/** @type {string} */ handle, /** @type {string} */ verdict, /** @type {string} */ pictures) => {
    const a = await r
      .tools(handle)
      .review_block({ blockId: r.blockId, verdict, ...(verdict === 'request_changes' ? { comments: [{ line: 3, text: 'Why?' }] } : {}) });
    expect(a.ok, a.message).toBe(true);
    const it = r.itemOf();
    const reviews = it.reviews.map((/** @type {any} */ e, /** @type {number} */ i) => (i === it.reviews.length - 1 ? { ...e, pictures } : e));
    rt.threads.patchItem(r.where, it.id, { reviews });
  };
  await said('critic', 'approve', 'not-received');
  await expect(line).toContainText('criticapproved without having received the pictures');
  await said('perf', 'approve', 'received');
  await expect(line).toContainText('perfapproved');
  await said('style', 'request_changes', 'not-received');
  await expect(line).toContainText('styleasked for changes without having received the pictures');
  await expect(line.getByText('without having received the pictures')).toHaveCount(2);
});

test('a verdict given the pictures only as files to open says so (#2581 round 13)', async ({ page }) => {
  const r = await room.open(page, 'Files', { content: '# The chart\n\nIt falls.', required: ['critic'] });
  const a = await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'approve' });
  expect(a.ok, a.message).toBe(true);
  const it = r.itemOf();
  room.app.rt.threads.patchItem(r.where, it.id, { reviews: it.reviews.map((/** @type {any} */ e) => ({ ...e, pictures: 'files-given' })) });
  await expect(r.block.locator('.rv-who')).toContainText('criticapproved given the pictures only as files to open');
});
