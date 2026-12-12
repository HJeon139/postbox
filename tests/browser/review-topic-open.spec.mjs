// Where a topic thread’s panel opens, on the many-revision fixture (tests/browser/review-rounds.mjs): at the top of its
// newest item when that’s a review, at the message a link names (#2211), and otherwise at its end, following it. Moved from review-stability.spec.mjs.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-topic-open');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** How far a review’s item, its speaker line and then the block, starts below the top of its panel. */
const topGap = (block) =>
  block.evaluate(
    (b) =>
      /** @type {Element} */ (b.closest('[data-key]')).getBoundingClientRect().top - /** @type {Element} */ (b.closest('.sp-body')).getBoundingClientRect().top,
  );

test('a topic thread opens at the top of the review waiting on the person, not past it', async ({ page }) => {
  const r = await room.open(page, 'Opens at the top', { topic: true, revisions: 10 });
  const body = page.locator('.sp-body');
  await expect.poll(() => body.evaluate((b) => b.scrollHeight > 2 * b.clientHeight), { message: 'a review taller than the panel' }).toBe(true);
  await settled(page);
  expect(Math.abs(await topGap(r.block)), 'the review’s top at the top of the panel').toBeLessThan(2);
});

test('a topic thread opens at the top of a review shorter than the panel until its diagram is drawn', async ({ page }) => {
  const diagram = ['```mermaid', 'graph TD', ...Array.from({ length: 14 }, (_v, i) => `  N${i}-->N${i + 1}`), '```'].join('\n');
  const r = await room.open(page, 'Late diagram, topic', { topic: true, content: `# A short plan\n\nOne paragraph.\n\n${diagram}` });
  await expect(r.block.locator('figure.diagram iframe[data-sized]')).toBeAttached();
  const body = page.locator('.sp-body');
  await expect.poll(async () => (await r.block.evaluate((b) => b.clientHeight)) > (await body.evaluate((b) => b.clientHeight))).toBe(true);
  await settled(page);
  expect(Math.abs(await topGap(r.block)), 'the review’s top at the top of the panel').toBeLessThan(2);
  // The person’s own scroll holds from then on.
  await r.block.getByText('One paragraph.').hover();
  await page.mouse.wheel(0, 200);
  await settled(page);
  expect(await topGap(r.block), 'where they scrolled to').toBeLessThan(-150);
});

test('a topic thread whose newest item is a closed review opens at its top too', async ({ page }) => {
  const r = await room.open(page, 'Closed, topic', { topic: true });
  const closed = r.tools('author').update_block({ block: { id: r.blockId, withdraw: 'Handled in the conversation.' } });
  expect(closed.ok, closed.message).toBe(true);
  // An item after it that draws nothing, as a reply Postbox replaced does, changes nothing the person sees.
  arrange.post(room.app.rt, r.where, { kind: 'agent', text: 'Replaced.', status: 'replaced' });
  await page.reload();
  await synced(page, room.app);
  await expect(r.block.getByText('Handled in the conversation.')).toBeAttached();
  await settled(page);
  expect(Math.abs(await topGap(r.block)), 'the review’s top at the top of the panel').toBeLessThan(2);
});

test('a link to a message in a thread whose newest item is a review opens at that message', async ({ page }) => {
  const r = await room.open(page, 'Linked, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  const said = Array.from({ length: 12 }, (_v, i) =>
    arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Note ${i + 1}: ${'the plan needs a number here. '.repeat(20)}` }),
  );
  // The review asks again, so it’s the newest item, below the notes.
  const long = Array.from({ length: 60 }, (_v, i) => `Paragraph ${i + 1} of the plan.`).join('\n\n');
  r.reviseTo(long, '# A short plan\n\nOne paragraph.');
  const linkTo = (i) => `${room.app.origin}/#/t/${r.thread.id}/side/${r.where}?m=${said[i].id}`;
  const note = (i) => page.locator('.sp-body').getByText(`Note ${i + 1}:`);
  // Opened cold, then from the conversation with the thread’s items already loaded.
  await page.goto('about:blank');
  await page.goto(linkTo(5));
  await synced(page, room.app);
  await expect(note(5)).toBeInViewport();
  await settled(page);
  await expect(note(5), 'still there once the panel settles').toBeInViewport();
  await page.locator('aside.sidepanel').getByRole('button', { name: 'Close thread' }).click();
  await expect(page.locator('aside.sidepanel')).toHaveCount(0);
  await page.evaluate((to) => {
    location.href = to;
  }, linkTo(2));
  await expect(note(2)).toBeInViewport();
  await settled(page);
  await expect(note(2), 'still there, opened again').toBeInViewport();
});

test('a topic thread whose newest item is a long message, not a review, opens at its end', async ({ page }) => {
  const r = await room.open(page, 'Long message, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  const long = Array.from({ length: 80 }, (_v, i) => `Finding ${i + 1}: the plan needs a number here.`).join('\n\n');
  arrange.post(room.app.rt, r.where, { kind: 'agent', text: long });
  await page.reload();
  await synced(page, room.app);
  const body = page.locator('.sp-body');
  await expect(body.getByText('Finding 80:')).toBeAttached();
  await expect.poll(() => body.evaluate((b) => b.scrollHeight > 2 * b.clientHeight), { message: 'a message taller than the panel' }).toBe(true);
  await settled(page);
  expect(await body.evaluate((b) => Math.round(b.scrollHeight - b.clientHeight - b.scrollTop)), 'at its end').toBeLessThanOrEqual(2);
});

test('a topic thread whose newest item is a choice, a block but not a review, opens at its end', async ({ page }) => {
  const r = await room.open(page, 'Choice, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  // Taller than the panel, so its top and its end are different places.
  const options = Array.from({ length: 12 }, (_v, i) => ({ id: `o${i}`, label: `Option ${i + 1}`, description: 'It needs a number here. '.repeat(8) }));
  const shown = r.tools('author').show_block({
    block: { id: 'which', type: 'choice', version: 1, title: 'Which plan?', fallback: 'Which plan?', prompt: 'Which plan first?', options },
  });
  expect(shown.ok, shown.message).toBe(true);
  await page.reload();
  await synced(page, room.app);
  const body = page.locator('.sp-body');
  const choice = body.locator('[data-block-item]').last();
  await expect(choice).toContainText('Which plan first?');
  await settled(page);
  expect(await choice.evaluate((b) => b.clientHeight), 'a choice taller than the panel').toBeGreaterThan(await body.evaluate((b) => b.clientHeight));
  expect(await body.evaluate((b) => Math.round(b.scrollHeight - b.clientHeight - b.scrollTop)), 'at its end').toBeLessThanOrEqual(2);
});

test('a topic thread whose waiting review is shorter than the panel still follows its end as messages arrive', async ({ page }) => {
  const r = await room.open(page, 'Short, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  await settled(page);
  for (let i = 1; i <= 30; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Note ${i} on the plan.` });
  await synced(page, room.app);
  await expect(page.locator('.sp-body').getByText('Note 30 on the plan.'), 'the newest message in view').toBeInViewport();
});
