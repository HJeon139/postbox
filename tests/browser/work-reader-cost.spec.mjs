// The standing-ask reader’s calls have no turn, so their cost is on `reader` entries of the work ledger of their own
// (#2310, server/standing-reader.mjs). Work counts them in the room’s total, and in no agent’s: the overview as the
// server’s index gives it when Work opens and as the page adds one that arrives while it’s open, and full-screen Work
// as its detail gives it, so the two views agree.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;

/**
 * A room whose one agent ran one $0.10 turn with a command, so Work has something to show, and whose reader made
 * one $0.02 call. @param {string} title @returns {string} the conversation’s id
 */
function readerRoom(title) {
  const { rt } = app;
  const p = rt.createPersona({ handle: `builder-${title.toLowerCase()}` });
  const conv = rt.createThread({ projectId: 'pr_reader', title, personaIds: [p.id] }).id;
  const se = arrange.agentIn(rt, conv);
  const by = { threadId: conv, sessionId: se.id, handle: se.handle, startedAt: 1, at: 1 };
  arrange.addWork(rt, conv, { ...by, kind: 'turn', id: `tu_${conv}`, turnId: `tu_${conv}`, status: 'done', ms: 2000, costUsd: 0.1 });
  arrange.addWork(rt, conv, { ...by, kind: 'command', id: `wc_${conv}`, turnId: `tu_${conv}`, command: 'npm test', state: 'done', exit: 0 });
  arrange.addWork(rt, conv, { kind: 'reader', id: `wr_${conv}`, threadId: conv, costUsd: 0.02, at: 2 });
  return conv;
}

test.beforeAll(async () => {
  app = await startPostbox('work-reader-cost', { demo: false });
  app.store.emit('project', { id: 'pr_reader', name: 'Reader', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('a reader entry’s cost counts in the overview’s spend, when Work opens and when one arrives', async ({ page }) => {
  const conv = readerRoom('Signups');
  await page.goto(`${app.origin}/#/t/${conv}?work`);
  await synced(page, app);
  // Spend is under More, folded, as a person finds it.
  await page.locator('#wc-more-s').click();
  const spend = page.locator('#wc-spend-h').locator('..');
  // The turn’s $0.10 and the reader’s $0.02, from the server’s index.
  await expect(spend).toContainText('$0.12 · 1 turn');
  arrange.addWork(app.rt, conv, { kind: 'reader', id: 'wr_later', threadId: conv, costUsd: 0.05, at: 3 });
  await synced(page, app);
  // Added live, to the room’s total and to no agent’s turns.
  await expect(spend).toContainText('$0.17 · 1 turn');
});

test('full-screen Work’s total counts a reader entry’s cost, as the overview does', async ({ page }) => {
  const conv = readerRoom('Bookings');
  await page.goto(`${app.origin}/#/t/${conv}?work&full=work`);
  await synced(page, app);
  await expect(page.locator('.pane-full .work-effort')).toContainText('$0.12');
});
