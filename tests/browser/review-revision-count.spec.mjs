// #2214: only a content change is a revision. On the many-revision fixture, the author’s replies and resolves between
// revisions leave the count as it was, so the header and the reviewers’ bar say the content’s revision.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { openThreads } from './review.mjs';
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
  await r.comment();
  const author = r.tools('author');
  const open = () => r.itemOf().block.threads.filter((/** @type {any} */ t) => t.status === 'open');
  const reply = (/** @type {string} */ text) => (/** @type {any} */ t) => ({ ...t, comments: [...t.comments, { author: '@author', text }] });
  // A reply alone, as an agent re-sends the block without previous; then a resolve alone.
  const replied = await author.update_block({
    block: { ...base, threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (t.status === 'open' ? reply('Looking.')(t) : t)) },
  });
  expect(replied.ok, replied.message).toBe(true);
  const resolved = await author.update_block({
    block: { ...base, threads: r.itemOf().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) },
  });
  expect(resolved.ok, resolved.message).toBe(true);
  expect(open()).toHaveLength(0);
  expect(r.itemOf().revision).toBe(10);
  await synced(page, room.app);
  await expect(r.block.locator('.app-note'), 'the diff is still the content’s').toHaveText('Changes since revision 9');
  await openThreads(r.block);
  await expect(r.block.getByText('Looking.').first(), 'and the replies show').toBeAttached();
  await expect(r.block.locator('.rv-who')).toContainText('criticasked for changes');

  await r.revise();
  expect(r.itemOf().revision).toBe(11);
  await synced(page, room.app);
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 11');
});

test('#2214 a reply, a resolve, a reopen or a new title, each drawn as it lands, keeps the revision’s number and moves nothing; a content revision counts', async ({
  page,
}) => {
  const r = await room.open(page, 'No notice for replies', { revisions: 3 });
  const base = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'The storage plan', format: 'markdown', content: draftAt(3) };
  await r.comment();
  await synced(page, room.app);
  const author = r.tools('author');
  const revision = r.block.locator('.rv-revision');
  const view = r.block.locator('[aria-label="View"] [aria-checked="true"]');
  /** Where the review is: its place among the conversation’s items, which a revision that asks again would move to the end. */
  const place = () =>
    page.evaluate((id) => {
      const items = [...document.querySelectorAll('#main > .item')];
      return { at: items.findIndex((x) => x.querySelector(`[data-block-item="${id}"]`)), of: items.length };
    }, r.itemOf().id);
  const was = { place: await place(), view: await view.textContent() };
  const threads = () => r.itemOf().block.threads;
  const steps = {
    'a reply': () => ({ threads: threads().map((/** @type {any} */ t) => ({ ...t, comments: [...t.comments, { author: '@author', text: 'Looking.' }] })) }),
    'a resolve': () => ({ threads: threads().map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) }),
    'a reopen': () => ({ threads: threads().map((/** @type {any} */ t) => ({ ...t, status: 'open' })) }),
    'a new title': () => ({ title: 'storage-plan.md', threads: threads() }),
  };
  for (const [what, next] of Object.entries(steps)) {
    const done = await author.update_block({ block: { ...base, ...next() } });
    expect(done.ok, done.message).toBe(true);
    await synced(page, room.app);
    await expect(revision, `${what}: still revision 3`).toContainText('Revision 3');
    expect({ place: await place(), view: await view.textContent() }, `${what}: nothing moved`).toEqual(was);
  }
  await expect(r.block.getByText('storage-plan.md'), 'the new title shows').toBeVisible();
  expect(r.itemOf().revision).toBe(3);

  await r.revise();
  await synced(page, room.app);
  await expect(revision).toContainText('Revision 4');
});
