// A message’s link to its topic thread says when a review there waits on the person, in the words an agent’s row uses,
// “1 open review”, and stops once they answer (#2211).

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { expectTidyText } from './text-layout.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('thread-open-review');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const DRAFT = '# A short plan\n\nOne paragraph.';
/** The thread’s line in the conversation. */
const lineOf = (page, r) => page.locator(`#main a.replies[href$="/side/${r.where}"]`);

test('the thread’s line says a review there is open, also after a reload, until the person answers', async ({ page }) => {
  const r = await room.open(page, 'Answered', { topic: true, content: DRAFT });
  const line = lineOf(page, r);
  await expect(line).toContainText('1 open review');
  await page.reload();
  await synced(page, room.app);
  await expect(line).toContainText('1 open review');
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await r.block.getByRole('button', { name: 'Submit review' }).click();
  await expect(line).not.toContainText('open review');
});

test('the line follows reviews as they come and go with the thread closed, and reads well in a narrow window', async ({ page }) => {
  const r = await room.open(page, 'Comes and goes', { topic: true, content: DRAFT });
  await page.goto(`${room.app.origin}/#/t/${r.thread.id}`);
  await synced(page, room.app);
  const line = lineOf(page, r);
  const second = r.tools('critic').show_block({
    block: { id: `second-${r.thread.id}`, type: 'review', version: 1, title: 'notes.md', fallback: 'Notes', format: 'markdown', content: DRAFT },
  });
  expect(second.ok, second.message).toBe(true);
  // Only reviews count: another kind of ask there isn’t one.
  const asked = r.tools('critic').show_block({
    block: {
      id: `pick-${r.thread.id}`,
      type: 'choice',
      version: 1,
      title: 'Which store?',
      fallback: 'Which store?',
      options: [
        { id: 'a', label: 'Files' },
        { id: 'b', label: 'SQLite' },
      ],
    },
  });
  expect(asked.ok, asked.message).toBe(true);
  await synced(page, room.app);
  await expect(line).toContainText('2 open reviews');
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await settled(page);
    await expectTidyText(page);
  }
  for (const [handle, id] of [
    ['author', r.blockId],
    ['critic', `second-${r.thread.id}`],
  ]) {
    const closed = await r.tools(handle).update_block({ block: { id, withdraw: 'Handled.' } });
    expect(closed.ok, closed.message).toBe(true);
  }
  await expect(line).toBeVisible();
  await expect(line).not.toContainText('open review');
});
