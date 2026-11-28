// What the UAT tester reads of a reply it hasn't scrolled to (tools/uat/driver.mjs, items()). The transcript lets the
// browser skip items off screen (`content-visibility: auto`, #712), and Chromium gives a skipped item's innerText as
// "". So a tester whose view stopped above the end read the agent's newest replies as blank, though the server had
// their text, and decided on that. The driver reads every item, wherever the view is.

import { expect, test } from '@playwright/test';
import { driver } from '../../tools/uat/driver.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';
import { runnerPage } from './runner-page.mjs';
import { LONG, open as openIn, room as roomIn } from './view-read-fixture.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('uat-read-skipped');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('the tester reads the text of replies below the view, which the transcript skips', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the UAT driver works the page through Chromium’s DevTools protocol');
  const { t, say } = roomIn(app, 'Replies below the view');
  await openIn(app, page, t);
  // Read from the top, as the tester did when a long card held its view: the newest replies are far below it.
  await page.evaluate(() => /** @type {Element} */ (document.scrollingElement).scrollTo(0, 0));
  await settled(page);
  const last = [LONG(901), LONG(902)];
  for (const text of last) say(text);
  // Both replies on the page before it's read: they reach it over the event stream (POSTBOX_STREAM_LAG holds them back).
  await synced(page, app);
  await settled(page);
  const skipped = await page.evaluate(
    (/** @type {string} */ id) =>
      [...document.querySelectorAll(`.transcript.cv-skip[data-thread="${id}"] > .item`)].filter((n) => n.getBoundingClientRect().top > innerHeight).length,
    t.id,
  );
  expect(skipped, 'the test reads items the browser may skip').toBeGreaterThan(5);

  const pageNow = () => page.evaluate(() => ({ nodes: document.body.querySelectorAll('*').length, top: document.scrollingElement?.scrollTop }));
  const before = await pageNow();
  const items = await driver(await runnerPage(page)).items();
  expect(await pageNow(), 'reading leaves the page as it was: no copy left behind, the view where it was').toEqual(before);
  const agentTexts = items.filter((i) => i.text?.includes('The observation is the only outside evidence'));
  expect(agentTexts.length, 'every reply of the room is read').toBe(22);
  for (const text of last)
    expect(
      items.some((i) => i.text?.includes(text.slice(0, 40))),
      `the newest reply “${text.slice(0, 12)}…”`,
    ).toBe(true);
  expect(
    items.filter((i) => i.text === ''),
    'no item reads as blank',
  ).toEqual([]);
});
