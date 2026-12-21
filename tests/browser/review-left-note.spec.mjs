// The note before Submit on a review whose only required agent left without approving (#2545, designs/review-state.md,
// row 3a.28): it waits on its author whatever you say, not on the agent that left, and you aren’t asked. The header and the
// line are in review-standing.spec.mjs.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-left-note');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('3a.28 once its only required agent left, the note before Submit says the review waits on its author (#2545)', async ({ page }) => {
  const { rt } = room.app;
  const r = await room.open(page, 'Left note', { content: 'The budget is 40 GB.', required: ['critic'] });
  rt.deleteSession(arrange.agentIn(rt, r.thread.id, 'critic').id);
  await expect(r.block.locator('.rv-waits')).toHaveText('Waiting on author');
  const note = r.block.locator('.rv-also');
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(note).toHaveText('It still waits on author');
  await r.block.getByRole('radio', { name: 'Request changes' }).click();
  await expect(note).toHaveText('It still waits on author');
  await r.block.getByRole('radio', { name: 'Comment' }).click();
  await expect(note).toHaveText('');
});
