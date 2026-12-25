// What the page says once a required agent left (designs/review-state.md, rows 3a.27a and 3a.28): in the note before
// Submit, a review whose only required agent left without approving waits on its author whatever you say, not on the agent
// that left, and you aren’t asked (#2545); and one whose reviewer left with its request for changes open waits on its
// author first (#2554). The header and the line of the first are in review-standing.spec.mjs.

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

/** A review whose critic asked for changes, then left. @param {import('@playwright/test').Page} page @param {string} title @param {string[]} required */
async function criticLeft(page, title, required) {
  const { rt } = room.app;
  const r = await room.open(page, title, { content: 'The budget is 40 GB.', required });
  const asked = await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'request_changes', comments: [{ line: 1, text: 'Why 40?' }] });
  expect(asked.ok, asked.message).toBe(true);
  rt.deleteSession(arrange.agentIn(rt, r.thread.id, 'critic').id);
  await expect(r.block.locator('.rv-waits')).toHaveText('Waiting on author');
  await expect(r.block.locator('.rv-state')).toHaveText('Rejected');
  return r;
}

test('3a.27a an agent left with its request open, and you’re required too: the line still says you’re asked last (#2554)', async ({ page }) => {
  const r = await criticLeft(page, 'Left asking you', ['critic', 'you']);
  // critic’s turn, on a backend that opens files, got the draft’s chart only as a file to open (#2581 round 13).
  await expect(r.block.locator('.rv-who')).toHaveText('criticasked for changes given the pictures only as files to openYou’reasked last');
});

test('3a.27a an agent left with its request open, and another is still here: the note names the author and that agent (#2554)', async ({ page }) => {
  const { rt } = room.app;
  const r = await criticLeft(page, 'Left asking perf', ['critic', 'perf']);
  const note = r.block.locator('.rv-also');
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(note).toHaveText('It still waits on author and perf');
  await r.block.getByRole('radio', { name: 'Request changes' }).click();
  await expect(note).toHaveText('You’ll be asked to approve it too');
  // With perf gone too, only its author can move it on.
  rt.deleteSession(arrange.agentIn(rt, r.thread.id, 'perf').id);
  await expect(note).toHaveText('It still waits on author');
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(note).toHaveText('It still waits on author');
});
