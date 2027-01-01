// This spec checks the UAT driver’s thread link (#720, #887). Through the runner’s own `openPane('thread', …)`, sent
// over the DevTools protocol, it opens a topic from its `a.replies` link, found by its class rather than its words, and
// a message with no topic yet through “Reply in thread”. The gate’s run with the stream 300 ms late covers a topic that
// arrives late.

import { expect, test } from '@playwright/test';
import { driver } from '../../tools/uat/driver.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { sideRoom } from './side-threads.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('uat-thread-link');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** tools/browser.mjs’s page, over this one: evaluate and send. */
async function runnerPage(page) {
  const cdp = await page.context().newCDPSession(page);
  return {
    evaluate: (/** @type {string} */ expr) => page.evaluate(expr),
    send: (/** @type {string} */ method, /** @type {any} */ params) => cdp.send(/** @type {any} */ (method), params),
  };
}

/** @researcher’s message in a thread. */
const says = (/** @type {any} */ r, /** @type {string} */ threadId, /** @type {string} */ text) =>
  arrange.post(app.rt, threadId, { kind: 'agent', sessionId: r.researcher.id, personaId: r.researcher.personaId, handle: 'researcher', text, status: 'done' });
async function open(page, r) {
  await page.goto(`${app.origin}/#/t/${r.room.id}`);
  await synced(page, app);
}

test('the driver opens a topic with a reply from its “1 reply” link (#720)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the UAT driver works the page through Chromium’s DevTools protocol');
  const r = sideRoom(app, 'One reply');
  const root = says(r, r.room.id, 'The 1908 edition drops two chapters.');
  const topic = app.rt.startTopic(r.room.id, root.id).threadId;
  says(r, topic, 'Chapters 9 and 12.');
  await open(page, r);
  await expect(page.locator(`#main [data-key="${root.id}"] .msg-actions a.replies`)).toContainText('1 reply');
  const sizes = await driver(await runnerPage(page)).openPane('thread', root.id);
  expect(sizes.thread, 'the thread panel, in the right pane').not.toBeNull();
  await expect(page.locator(`.sidepanel .transcript[data-thread="${topic}"] .item`, { hasText: 'Chapters 9 and 12.' })).toBeVisible();
});

test('the driver opens a message with no topic yet through “Reply in thread” (#887)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'the UAT driver works the page through Chromium’s DevTools protocol');
  const r = sideRoom(app, 'No topic yet');
  const root = says(r, r.room.id, 'The 1912 edition adds a preface.');
  await open(page, r);
  await expect(page.locator(`#main [data-key="${root.id}"] .msg-actions`).getByRole('button', { name: 'Reply in thread' })).toHaveCount(1);
  const sizes = await driver(await runnerPage(page)).openPane('thread', root.id);
  expect(sizes.thread, 'the thread panel, in the right pane').not.toBeNull();
  await expect(page.locator('.sidepanel #side-input')).toBeVisible();
});
