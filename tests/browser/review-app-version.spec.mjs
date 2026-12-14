// #2214: an app review's answer is measured against the version of the app the person's page showed. The person
// picks v1 from the app's version menu after the agent shipped v2, which is the review's revision 2 (#2221), and approves:
// that approval is of v1, so a title-only update after it is a revision of the review, and asks again.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { reviewIn } from '../review-item.mjs';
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

/** An app review with v2 of its app out, and v1 on the person’s page, picked from the version menu. */
async function onV1(/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ id) {
  const { rt, store } = app;
  const thread = rt.createThread({
    projectId: Object.values(store.state.projects)[0].id,
    title: `Versions, ${id}`,
    personaIds: [arrange.persona(rt, 'researcher').id],
  });
  const tools = rt.toolsFor(arrange.agentIn(rt, thread.id).id);
  const review = { id: `rv-${id}`, type: 'review', version: 1, title: 'The tally', fallback: 'Review the app', format: 'app', appId: id };
  expect(tools.show_app({ id, title: 'Tally', code: '<main><p>One</p></main>' }).ok).toBe(true);
  expect(tools.show_block({ block: review }).ok).toBe(true);
  expect((await tools.update_app({ id, code: '<main><p>Two</p></main>' })).ok).toBe(true);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const appItem = store.items(thread.id).find((i) => i.kind === 'app' || (i.kind === 'block' && i.block.type === 'app' && i.block.id === id));
  const item = () => reviewIn(rt, thread.id, `rv-${id}`);
  const menuButton = page.locator(`#main [data-key="${appItem.id}"] .app-bar [aria-haspopup="menu"]`);
  await expect(menuButton).toHaveText(/^v2 · /);
  await menuButton.click();
  await page.getByRole('menuitem', { name: /^v1 · / }).click();
  await expect(menuButton, 'v1 is on screen').toHaveText(/^v1 · /);
  return { tools, review, item, block: page.locator(`#main [data-key="${item().id}"]`) };
}

test('#2214 an approval of v1, picked from the version menu after v2 shipped, asks again on a title-only update', async ({ page }) => {
  const { tools, review, item, block } = await onV1(page, 'tally');
  const radio = block.getByRole('radio', { name: 'Approve', exact: true });
  await radio.click();
  await expect(radio).toHaveAttribute('aria-checked', 'true');
  await block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(block.locator('.answered-note')).toBeVisible();
  await expect.poll(() => item().answer?.read, { message: 'the agent read the approval' }).toBe(true);
  const said = await tools.update_block({ block: { ...review, title: 'The tally, renamed' } });
  expect(said.ok, said.message).toBe(true);
  expect(item().revision, 'the approval was of v1, so v2 asks again').toBe(3);
  expect(item().answered).toBe(false);
});

test('#2217 a dismissal of v1, with v2 out, is of v1 too: the author’s update for v2 opens the review', async ({ page }) => {
  const { tools, review, item, block } = await onV1(page, 'score');
  await block.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(block.locator('.closed-note')).toBeVisible();
  await expect.poll(() => item().answer?.read, { message: 'the agent read the dismissal' }).toBe(true);
  expect((await tools.update_block({ block: review })).ok).toBe(true);
  expect(item().closed, 'v2 is new to the person').toBe(null);
  expect(item().revision).toBe(3);
});

test('#2221 new code of an accepted app puts its review in review again on the page, in its place, and an approval accepts it', async ({ page }) => {
  const { rt, store } = app;
  const personaIds = [arrange.persona(rt, 'researcher').id, (arrange.persona(rt, 'critic') ?? rt.createPersona({ handle: 'critic' })).id];
  const thread = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: 'New code', personaIds });
  const tools = rt.toolsFor(arrange.agentIn(rt, thread.id, 'researcher').id);
  const show = {
    id: 'rv-new',
    type: 'review',
    version: 1,
    title: 'The gauge',
    fallback: 'Review the app',
    format: 'app',
    appId: 'gauge',
    required: ['critic'],
  };
  tools.show_app({ id: 'gauge', title: 'Gauge', code: '<main><p>One</p></main>' });
  expect(tools.show_block({ block: show }).ok).toBe(true);
  const approve = async (/** @type {number} */ revision) => {
    const said = await rt.toolsFor(arrange.agentIn(rt, thread.id, 'critic').id).review_block({ blockId: 'rv-new', revision, verdict: 'approve' });
    expect(said.ok, said.message).toBe(true);
  };
  await approve(1);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  const item = store.items(thread.id).find((i) => i.block?.id === 'rv-new');
  const block = page.locator(`#main [data-key="${item.id}"]`);
  await expect(block.locator('.rv-state')).toHaveText('Accepted');

  await tools.update_app({ id: 'gauge', code: '<main><p>Two</p></main>' });
  await expect(block.locator('.rv-state')).toHaveText('In review');
  await expect(block.locator('.rv-who'), 'its approval was of the code before').not.toContainText('approved');
  await expect(block.locator('.rv-revision')).toContainText('2');
  await expect(page.locator('#main .moved'), 'neither left a line behind').toHaveCount(0);
  await approve(2);
  await expect(block.locator('.rv-state')).toHaveText('Accepted');
});
