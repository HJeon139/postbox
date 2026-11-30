// What the UAT runner reads off the page for its checks (tools/uat/run-files.mjs, readUi), read off a real page: the
// Agents section’s rows, which agents-section-members (#105) compares with the conversation’s agents. Its reading
// had gone stale, so it found no rows in every run and the check fired each time.

import { expect, test } from '@playwright/test';
import { PANEL_CHECKS } from '../../tools/uat/room-checks-panels.mjs';
import { SCREEN_CHECKS } from '../../tools/uat/room-checks-screen.mjs';
import { readUi } from '../../tools/uat/run-files.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('uat-read-ui', { demo: false });
  app.store.emit('project', { id: 'pr_ui', name: 'UI', folder: app.root });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('the runner reads each agent’s row in the Agents section, so agents-section-members finds them all', async ({ page }) => {
  const ids = ['reader', 'checker'].map((handle) => app.rt.createPersona({ handle }).id);
  const t = app.rt.createThread({ projectId: 'pr_ui', title: 'Two agents', personaIds: ids });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('.agents-sec .agent-btn')).toHaveCount(2);
  const ui = await readUi(page);
  expect(ui.agentRows.sort()).toEqual(['checker', 'reader']);
  const check = PANEL_CHECKS.find((c) => c.id === 'agents-section-members');
  expect(check?.run({ ui, state: app.rt.store.state, threads: [t.id] })).toEqual([]);
});

test('the runner counts a review’s raw table rows from wherever the view is, so review-table-raw can find them', async ({ page }) => {
  const { rt, store } = app;
  const t = rt.createThread({ projectId: 'pr_ui', title: 'A review off screen', personaIds: [rt.createPersona({ handle: 'drafter' }).id] });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  // A table the review shows as it was written: inside a code fence, its rows stay “| … |” text. Its title is a row
  // of pipes too, outside the document, which isn’t counted.
  const content = ['# Costs', '', '```', '| Name | Cost |', '|---|---|', '| Alpha | low |', '```'].join('\n');
  const block = { id: 'costs', type: 'review', version: 1, title: '| costs |', fallback: 'The costs', format: 'markdown', content };
  const shown = rt.toolsFor(arrange.agentIn(rt, t.id).id).show_block({ block });
  expect(shown.ok, shown.message).toBe(true);
  await synced(page, app);
  const item = /** @type {any} */ (store.items(t.id).find((i) => i.kind === 'block'));
  const card = page.locator(`[data-key="${item.id}"]`);
  await expect(card.locator('.rv-doc')).toBeVisible();
  const onScreen = (await readUi(page)).reviewRawRows;
  expect(onScreen[item.id], 'the rows read with the review on screen').toBe(3);

  // The browser skips an item off screen (#712), where the review’s text read as "" and its rows as none (#2078).
  for (let i = 0; i < 30; i++) arrange.post(rt, t.id, { kind: 'user', text: `A later line, ${i}.` });
  await synced(page, app);
  await page.evaluate(() => /** @type {Element} */ (document.scrollingElement).scrollTo(0, 1e9));
  await expect.poll(() => card.evaluate((n) => n.getBoundingClientRect().bottom), { message: 'the review far above the view' }).toBeLessThan(-400);
  await settled(page);
  const ui = await readUi(page);
  expect(ui.reviewRawRows, 'the same rows with the review off screen').toEqual(onScreen);
  const check = SCREEN_CHECKS.find((c) => c.id === 'review-table-raw');
  expect(check?.run({ ui, state: store.state, threads: [t.id] }).length, 'review-table-raw finds the raw table').toBe(1);
});
