// #2214: an app review's answer is measured against the version of the app the person's page showed. The person
// picks v1 from the app's version menu after the agent shipped v2, and approves: that approval is of v1, so a title-only
// update after it is a revision of the review, and asks again.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('review-app-version');
  arrange.withAdapter(app.rt, { name: 'mock', async deliver() {} });
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test('#2214 an approval of v1, picked from the version menu after v2 shipped, asks again on a title-only update', async ({ page }) => {
  const { rt, store } = app;
  const thread = rt.createThread({
    projectId: Object.values(store.state.projects)[0].id,
    title: 'Versions',
    personaIds: [arrange.persona(rt, 'researcher').id],
  });
  const tools = rt.toolsFor(arrange.agentIn(rt, thread.id).id);
  const review = { id: 'rv-ver', type: 'review', version: 1, title: 'The tally', fallback: 'Review the app', format: 'app', appId: 'tally' };
  expect(tools.show_app({ id: 'tally', title: 'Tally', code: '<main><p>One</p></main>' }).ok).toBe(true);
  expect(tools.show_block({ block: review }).ok).toBe(true);
  expect(tools.update_app({ id: 'tally', code: '<main><p>Two</p></main>' }).ok).toBe(true);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const appItem = store.items(thread.id).find((i) => i.kind === 'app' || (i.kind === 'block' && i.block.type === 'app' && i.block.id === 'tally'));
  const item = () => store.items(thread.id).find((i) => i.kind === 'block' && i.block.id === 'rv-ver');
  const menuButton = page.locator(`#main [data-key="${appItem.id}"] .app-bar [aria-haspopup="menu"]`);
  await expect(menuButton).toHaveText(/^v2 · /);
  await menuButton.click();
  await page.getByRole('menuitem', { name: /^v1 · / }).click();
  await expect(menuButton, 'v1 is on screen').toHaveText(/^v1 · /);
  const block = page.locator(`#main [data-key="${item().id}"]`);
  const radio = block.getByRole('radio', { name: 'Approve', exact: true });
  await radio.click();
  await expect(radio).toHaveAttribute('aria-checked', 'true');
  await block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(block.locator('.answered-note')).toBeVisible();
  await expect.poll(() => item().answer?.read, { message: 'the agent read the approval' }).toBe(true);
  const said = tools.update_block({ block: { ...review, title: 'The tally, renamed' } });
  expect(said.ok, said.message).toBe(true);
  expect(item().revision, 'the approval was of v1, so v2 asks again').toBe(2);
  expect(item().answered).toBe(false);
});
