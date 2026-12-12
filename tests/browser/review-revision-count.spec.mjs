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

test('#2214 a reply, a resolve, a reopen or a new title, each drawn as it lands, shows no “Revision N arrived” and moves nothing; a content revision does', async ({
  page,
}) => {
  const r = await room.open(page, 'No notice for replies', { revisions: 3 });
  const base = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'The storage plan', format: 'markdown', content: draftAt(3) };
  r.comment();
  await synced(page, room.app);
  const author = r.tools('author');
  const notice = r.block.getByText(/^Revision \d+ arrived\./);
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
    const done = author.update_block({ block: { ...base, ...next() } });
    expect(done.ok, done.message).toBe(true);
    await synced(page, room.app);
    await expect(notice, `${what}: no notice`).toHaveCount(0);
    expect({ place: await place(), view: await view.textContent() }, `${what}: nothing moved`).toEqual(was);
  }
  await expect(r.block.getByText('storage-plan.md'), 'the new title shows').toBeVisible();
  expect(r.itemOf().revision).toBe(3);

  r.revise();
  await synced(page, room.app);
  await expect(notice, 'a content revision says so').toHaveText(/^Revision 4 arrived\./);
});
