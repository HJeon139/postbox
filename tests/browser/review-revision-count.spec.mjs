// #2214: only a content change is a revision. On the many-revision fixture, the author’s replies and resolves between
// revisions leave the count as it was, so the header and the reviewers’ bar say the content’s revision.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { draftAt, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-revision-count');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('#2214 replies and resolves at revision 10 leave it revision 10, and the next content change is 11', async ({ page }) => {
  const r = await room.open(page, 'Replies are not revisions', { revisions: 10 });
  const base = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'The storage plan', format: 'markdown', content: draftAt(10) };
  r.comment();
  const author = r.tools('author');
  const open = () => r.itemOf().block.threads.filter((/** @type {any} */ t) => t.status === 'open');
  const reply = (/** @type {string} */ text) => (/** @type {any} */ t) => ({ ...t, comments: [...t.comments, { author: '@author', text }] });
  // A reply alone, as an agent re-sends the block without previous; then a resolve alone.
  const replied = author.update_block({
    block: { ...base, threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (t.status === 'open' ? reply('Looking.')(t) : t)) },
  });
  expect(replied.ok, replied.message).toBe(true);
  const resolved = author.update_block({ block: { ...base, threads: r.itemOf().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) } });
  expect(resolved.ok, resolved.message).toBe(true);
  expect(open()).toHaveLength(0);
  expect(r.itemOf().revision).toBe(10);
  await synced(page, room.app);
  const changes = r.block.getByRole('radiogroup', { name: 'Changes' });
  await expect(changes.getByRole('radio', { name: 'Diff revision 9 → 10', exact: true }), 'the diff is still the content’s').toBeVisible();
  await expect(r.block.getByText('Looking.').first(), 'and the replies show').toBeAttached();
  // Every reviewer reviewed this revision, so the bar names none as on an earlier one.
  await expect(r.block.locator('.rv-reviewers')).not.toContainText(', on revision');

  r.revise();
  expect(r.itemOf().revision).toBe(11);
  await synced(page, room.app);
  await expect(r.block.getByText('Revision 11 arrived.', { exact: false })).toBeVisible();
});
