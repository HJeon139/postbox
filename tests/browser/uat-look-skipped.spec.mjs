// What the UAT tester sees when it looks while agents work (tools/uat/look-step.mjs). The look reads the conversation's
// last items, and the transcript lets the browser skip items off screen (`content-visibility: auto`, #712), where
// Chromium gives an item's innerText as "". So a tester whose view had stopped above the end saw the newest replies as
// blank. The look reads them wherever the view is, as items() does (uat-read-skipped.spec.mjs).

import { expect, test } from '@playwright/test';
import { driver } from '../../tools/uat/driver.mjs';
import { lookStep } from '../../tools/uat/look-step.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';
import { runnerPage } from './runner-page.mjs';
import { LONG, open as openIn, room as roomIn } from './view-read-fixture.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('uat-look-skipped');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('the tester’s look reads the newest replies below the view, which the transcript skips', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the UAT driver works the page through Chromium’s DevTools protocol');
  const { t, say } = roomIn(app, 'A look from above');
  await openIn(app, page, t);
  await page.evaluate(() => /** @type {Element} */ (document.scrollingElement).scrollTo(0, 0));
  await settled(page);
  const last = [LONG(911), LONG(912)];
  for (const text of last) say(text);
  await synced(page, app);
  await settled(page);
  const skipped = await page.evaluate(
    (/** @type {string} */ id) =>
      [...document.querySelectorAll(`.transcript.cv-skip[data-thread="${id}"] > .item`)].filter((n) => n.getBoundingClientRect().top > innerHeight).length,
    t.id,
  );
  expect(skipped, 'the look reads items the browser may skip').toBeGreaterThan(5);

  const pageNow = () => page.evaluate(() => ({ nodes: document.body.querySelectorAll('*').length, top: document.scrollingElement?.scrollTop }));
  const before = await pageNow();
  const look = await lookStep({ d: driver(await runnerPage(page)) });
  expect(await pageNow(), 'looking leaves the page as it was').toEqual(before);
  const lines = look.split('\n').slice(1);
  expect(lines.length, 'the look reads the last 12 items').toBe(12);
  expect(
    lines.filter((l) => l === 'Posted: ' || l === 'Running: '),
    'no item reads as blank',
  ).toEqual([]);
  for (const text of last)
    expect(
      lines.some((l) => l.includes(text.slice(0, 40))),
      `the newest reply “${text.slice(0, 12)}…”`,
    ).toBe(true);
});
