// What the UAT tester reads of a reply it hasn't scrolled to (tools/uat/driver.mjs, items()). The transcript lets the
// browser skip items off screen (`content-visibility: auto`, #712), and Chromium gives a skipped item's innerText as
// "". So a tester whose view stopped above the end read the agent's newest replies as blank, though the server had
// their text, and decided on that. The driver reads every item, wherever the view is.

import { expect, test } from '@playwright/test';
import { driver } from '../../tools/uat/driver.mjs';
import { lookStep } from '../../tools/uat/look-step.mjs';
import * as arrange from '../arrange.mjs';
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

test('reading an app below the view doesn’t load the app again', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the UAT driver works the page through Chromium’s DevTools protocol');
  const { rt } = app;
  const { t, say } = roomIn(app, 'An app below the view');
  await openIn(app, page, t);
  const id = `app-${t.id}`;
  const code = '<!doctype html><html><body><h1>Tally</h1><button>Count</button></body></html>';
  rt.toolsFor(arrange.sessionsIn(rt, t.id)[0].id).show_app({ id, title: 'Tally', code, permissions: [] });
  await expect.poll(() => rt.store.state.apps[id]?.check.status, { message: 'the app to pass its check', timeout: 15_000 }).toMatch(/^(passed|note)$/);
  say(LONG(921));
  await synced(page, app);
  await expect(page.locator('iframe.app-iframe'), 'the app to load').toHaveAttribute('data-sized', '1');
  await page.evaluate(() => /** @type {Element} */ (document.scrollingElement).scrollTo(0, 0));
  await settled(page);
  const appItem = page.locator('.transcript > .item', { has: page.locator('.appframe') });
  expect(
    await appItem.evaluate((n) => n.getBoundingClientRect().top - innerHeight),
    'the app’s item is far below the view, where the browser skips it',
  ).toBeGreaterThan(400);

  /** @type {string[]} */
  const loads = [];
  page.on('request', (r) => r.url().includes('/sandbox/') && loads.push(new URL(r.url()).pathname));
  const d = driver(await runnerPage(page));
  const items = await d.items();
  const look = await lookStep({ d });
  // A request the copy started has left the page by the next frame; the app’s own state follows it to the server.
  await settled(page);
  await synced(page, app);
  expect(items.find((i) => i.app)?.text, 'the app’s item is read').toContain('Tally');
  expect(look, 'the look reads it too').toContain('Tally');
  expect(loads, 'neither read asks the server for the app').toEqual([]);
});
