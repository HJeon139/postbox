// The standing-ask reader’s calls have no turn, so their cost is on `reader` entries of the work ledger of their own
// (#2310, server/standing-reader.mjs). Work’s overview counts them in the room’s spend, and in no agent’s: as the
// server’s index gives it when Work opens, and as the page adds one that arrives while it’s open.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {string} */
let conv;
/** @type {any} */
let se;
test.beforeAll(async () => {
  app = await startPostbox('work-reader-cost', { demo: false });
  const { rt, store } = app;
  store.emit('project', { id: 'pr_reader', name: 'Reader', folder: app.root });
  const p = rt.createPersona({ handle: 'builder' });
  conv = rt.createThread({ projectId: 'pr_reader', title: 'Signups', personaIds: [p.id] }).id;
  se = arrange.agentIn(rt, conv);
  arrange.addWork(rt, conv, {
    kind: 'turn',
    id: 'tu_one',
    turnId: 'tu_one',
    threadId: conv,
    sessionId: se.id,
    handle: se.handle,
    startedAt: 1,
    at: 1,
    status: 'done',
    ms: 2000,
    costUsd: 0.1,
  });
  // A command, so Work has something to show beside what it took.
  arrange.addWork(rt, conv, {
    kind: 'command',
    id: 'wc_one',
    turnId: 'tu_one',
    threadId: conv,
    handle: se.handle,
    command: 'npm test',
    startedAt: 1,
    state: 'done',
    exit: 0,
  });
  arrange.addWork(rt, conv, { kind: 'reader', id: 'wr_one', threadId: conv, costUsd: 0.02, at: 2 });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** The overview’s Spend section. @param {import('@playwright/test').Page} page */
const spend = (page) => page.locator('#wc-spend-h').locator('..');

test('a reader entry’s cost counts in the overview’s spend, when Work opens and when one arrives', async ({ page }) => {
  await page.goto(`${app.origin}/#/t/${conv}?work`);
  await synced(page, app);
  // Spend is under More, folded, as a person finds it.
  await page.locator('#wc-more-s').click();
  await expect(page.locator('#wc-spend-h')).toBeVisible();
  // The turn’s $0.10 and the reader’s $0.02, from the server’s index.
  await expect(spend(page)).toContainText('$0.12 · 1 turn');
  arrange.addWork(app.rt, conv, { kind: 'reader', id: 'wr_two', threadId: conv, costUsd: 0.05, at: 3 });
  await synced(page, app);
  // Added live, to the room’s total and to no agent’s turns.
  await expect(spend(page)).toContainText('$0.17 · 1 turn');
});
