// This spec checks where a topic thread’s panel opens, on the many-revision fixture (review-rounds.mjs): at the top of
// its newest item when that’s a review, open or closed, even one its diagram makes taller later; at the message a link
// names (#2211); and otherwise at its end, following it.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, settled, synced } from './postbox.mjs';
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

/** A review shorter than the panel until its diagram is drawn: draw() lets the diagram come. @param {import('@playwright/test').Page} page @param {string} title */
async function shortUntilDrawn(page, title) {
  const diagram = ['```mermaid', 'graph TD', ...Array.from({ length: 24 }, (_v, i) => `  N${i}-->N${i + 1}`), '```'].join('\n');
  let go = () => {};
  const held = new Promise((ok) => (go = () => ok(null)));
  await page.route('**/sandbox/mermaid**', async (route) => {
    await held;
    await route.continue();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const r = await room.open(page, title, { topic: true, content: `# A short plan\n\nOne paragraph.\n\n${diagram}` });
  await settled(page);
  const draw = async () => {
    go();
    await expect(r.block.locator('figure.diagram iframe[data-sized]')).toBeAttached();
    await settled(page);
    await frames(page);
    const body = page.locator('.sp-body');
    expect(await r.block.evaluate((b) => b.clientHeight), 'taller than the panel').toBeGreaterThan(await body.evaluate((b) => b.clientHeight));
  };
  return { ...r, draw };
}

test('a topic thread still opens at its review’s top when a comment lands before the diagram is drawn', async ({ page }) => {
  const r = await shortUntilDrawn(page, 'Comment before the diagram');
  expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments: [{ line: 3, text: 'Say why.' }] })).ok).toBe(true);
  await synced(page, room.app);
  await settled(page);
  await r.draw();
  expect(Math.abs(await topGap(r.block)), 'the review’s top at the top of the panel').toBeLessThan(2);
});

for (const [how, act] of /** @type {[string, (page: import('@playwright/test').Page) => Promise<void>][]} */ ([
  ['clicks', (page) => page.mouse.click(1200, 60)],
  [
    'types',
    async (page) => {
      await page.locator('#side-input').focus();
      await page.keyboard.type('Hello');
    },
  ],
]))
  test(`a person who ${how} before the diagram is drawn keeps what they see where it is`, async ({ page }) => {
    const r = await shortUntilDrawn(page, `Acts first: ${how}`);
    await act(page);
    await settled(page);
    const was = await topGap(r.block);
    await r.draw();
    expect(Math.abs((await topGap(r.block)) - was)).toBeLessThan(2);
  });

for (const [how, go] of /** @type {[string, (page: import('@playwright/test').Page) => Promise<void>][]} */ ([
  ['End', (page) => page.keyboard.press('End')],
  [
    'the wheel',
    async (page) => {
      for (let i = 0; i < 40; i++) await page.mouse.wheel(0, 200);
    },
  ],
]))
  test(`a person who goes to the end of a topic’s review by ${how} stays there, following it, as a comment lands`, async ({ page }) => {
    const r = await room.open(page, `To its end by ${how}`, {
      topic: true,
      content: Array.from({ length: 80 }, (_v, i) => `Paragraph ${i} of it.`).join('\n\n'),
    });
    await settled(page);
    await r.block.getByText('Paragraph 3 of it.').click();
    await go(page);
    const transcript = page.locator('.transcript', { has: r.block });
    await expect(transcript).toHaveAttribute('data-view-mode', 'following');
    await settled(page);
    expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments: [{ line: 159, text: 'Say why.' }] })).ok).toBe(true);
    await synced(page, room.app);
    await settled(page);
    await expect(transcript, 'still following').toHaveAttribute('data-view-mode', 'following');
    expect(await page.locator('.sp-body').evaluate((b) => Math.round(b.scrollHeight - b.clientHeight - b.scrollTop)), 'at its end').toBeLessThanOrEqual(2);
  });

for (const [how, go] of /** @type {[string, (page: import('@playwright/test').Page, up: boolean) => Promise<void>][]} */ ([
  ['keys', (page, up) => page.keyboard.press(up ? 'Home' : 'End')],
  ['the wheel', (page, up) => page.mouse.wheel(0, up ? -900 : 2000)],
]))
  test(`a person who reads up a topic that ends in a short review, and comes back to its end by ${how}, follows it as a comment lands`, async ({ page }) => {
    const r = await room.open(page, `Short at the end, ${how}`, { topic: true, content: '# Short\n\nOne paragraph.' });
    for (let i = 0; i < 14; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Note ${i}. ${'words '.repeat(60)}` });
    await r.reviseTo('# Short\n\nOne paragraph, revised.', '# Short\n\nOne paragraph.');
    await page.reload();
    await synced(page, room.app);
    await settled(page);
    const transcript = page.locator('.transcript', { has: r.block });
    await r.block.getByText('One paragraph, revised.').click();
    await go(page, true);
    await expect(transcript).toHaveAttribute('data-view-mode', 'reading');
    await settled(page);
    await go(page, false);
    await expect(transcript).toHaveAttribute('data-view-mode', 'following');
    await settled(page);
    expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments: [{ line: 3, text: 'Say why.' }] })).ok).toBe(true);
    await synced(page, room.app);
    await settled(page);
    await expect(transcript, 'still following').toHaveAttribute('data-view-mode', 'following');
    expect(await page.locator('.sp-body').evaluate((b) => Math.round(b.scrollHeight - b.clientHeight - b.scrollTop)), 'at its end').toBeLessThanOrEqual(2);
  });

test('a topic thread whose newest item is a closed review opens at its top too', async ({ page }) => {
  const r = await room.open(page, 'Closed, topic', { topic: true });
  const closed = await r.tools('author').update_block({ block: { id: r.blockId, withdraw: 'Handled in the conversation.' } });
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
  await r.reviseTo(long, '# A short plan\n\nOne paragraph.');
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
