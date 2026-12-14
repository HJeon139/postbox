// The UAT’s tester answers in a review’s thread, which is one line until it’s opened (#2217): the driver opens it as a
// person does, from the name its line shows or the one its buttons give it. It drives the runner’s own driver against
// this page, through a stand-in for tools/browser.mjs’s page.

import { expect, test } from '@playwright/test';
import { driver } from '../../tools/uat/driver.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { runnerPage } from './runner-page.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('uat-review-thread');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);
test.beforeEach(({ browserName }) => test.skip(browserName !== 'chromium', 'the UAT driver works the page through Chromium’s DevTools protocol'));

/** A review with two threads by critic, on lines 1 and 12, the second on quoted words. */
async function asked(/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ title) {
  const r = await room.open(page, title, { content: Array.from({ length: 12 }, (_, i) => `Line ${i + 1} says so.`).join('\n\n') });
  const comments = [
    { line: 1, text: 'Why first?' },
    { line: 23, col: 1, endLine: 23, endCol: 7, quote: 'Line 12', text: 'Why last?' },
  ];
  const x = await r.tools('critic').review_block({ blockId: r.blockId, comments });
  expect(x.ok, x.message).toBe(true);
  await synced(page, room.app);
  const key = r.itemOf().id;
  return { r, key, d: driver(await runnerPage(page)), block: () => r.itemOf().block };
}

test('a reply goes in a closed thread, named as its line shows it or as its buttons do', async ({ page }) => {
  const { key, d, block } = await asked(page, 'Replies');
  const names = (await d.items()).find((/** @type {any} */ i) => i.key === key).buttons;
  const last = names.find((/** @type {string} */ n) => n.includes('Why last?'));
  expect(last, names.join(' | ')).toMatch(/^critic on line 23 /);
  await d.review(key, {
    comments: [
      { thread: 'critic’s thread on line 1', text: 'It comes first.' },
      { thread: last, text: 'It comes last.' },
    ],
  });
  await expect.poll(() => block().threads.map((/** @type {any} */ t) => t.comments.at(-1).text)).toEqual(['It comes first.', 'It comes last.']);
});

test('a closed thread opens by its line, then resolves by its button', async ({ page }) => {
  const { key, d, block } = await asked(page, 'Resolves');
  await d.act(key, { button: 'critic on line 1' });
  const names = (await d.items()).find((/** @type {any} */ i) => i.key === key).buttons;
  expect(names).toContain('Resolve critic’s thread on line 1');
  await d.act(key, { button: 'Resolve critic’s thread on line 1' });
  await expect.poll(() => block().threads[0].status).toBe('resolved');
});

test('a thread that isn’t there is said to be missing', async ({ page }) => {
  const { key, d } = await asked(page, 'Missing');
  await expect(d.review(key, { comments: [{ thread: 'critic’s thread on line 2', text: 'x' }] })).rejects.toThrow('critic’s thread on line 2');
});
