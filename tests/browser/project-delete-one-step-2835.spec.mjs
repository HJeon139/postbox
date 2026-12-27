// One delete per project, whichever of its confirms is pressed (#2835, case 1): Delete project holds the project’s
// step, not only the button pressed, as the Hosts tab’s confirms hold a host’s (#2808). So a confirm opened again while
// the delete is on its way, after Escape or with Settings closed and opened again, waits and sends nothing, and the
// delete’s answer closes whichever of the project’s confirms is open. Also what can happen in the same window: the
// delete refused, lost, never answering, or the project deleted by another page first.

import { expect, test } from '@playwright/test';
import { countWrites, writesSent } from './count-writes.mjs';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('project-delete-one-step-2835');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 800 } });

/** @typedef {import('@playwright/test').Page} Page */

const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };
const isDelete = (/** @type {import('@playwright/test').Request} */ r) => r.method() === 'DELETE';

/**
 * A new project, and the page with Settings open at Projects, its removals held back: the server deletes it before its
 * answer is let go, and its row stays until releaseEvent(page, 'remove'), so its confirm can be opened again. Gives its
 * id, how many DELETEs of it the page has sent, and how to open its delete confirm, which gives its Delete project.
 * @param {Page} page @param {string} name
 */
async function start(page, name) {
  const id = `pr_${name.toLowerCase().replace(/\W/g, '')}${Date.now()}`;
  app.rt.store.emit('project', { id, name, folder: `/tmp/${id}` });
  await countWrites(page);
  await holdStreamEvents(page);
  await page.goto(app.origin);
  await synced(page, app);
  await holdEvent(page, 'remove');
  const deletes = () => writesSent(page, new RegExp(`^DELETE /api/projects/${id}$`));
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const openSettings = async () => {
    await page.locator('header.topbar').getByRole('button', { name: 'Settings', exact: true }).click();
    await settings.getByRole('tab', { name: 'Projects' }).click();
  };
  const confirm = page.getByRole('alertdialog', { name: `Delete the project “${name}”?` });
  const openConfirm = async () => {
    await settings.locator('li.project-row', { hasText: name }).click();
    await settings.getByRole('button', { name: `Delete project ${name}…` }).click();
    await expect(confirm).toBeVisible();
    return confirm.getByRole('button', { name: 'Delete project', exact: true });
  };
  await openSettings();
  return { id, deletes, settings, openSettings, confirm, openConfirm };
}

/** Presses Delete project with Enter, its answer held as `o` says. @param {Page} page @param {any} go @param {object} [o] */
async function press(page, go, o = {}) {
  let n = 0;
  // The first delete only: one sent after it goes on.
  const step = await holdAnswers(page, '**/api/projects/*', (r) => isDelete(r) && n++ === 0, o);
  await go.focus();
  await page.keyboard.press('Enter');
  await step.fetched;
  return step;
}

/** Presses an action that should be held, with a key and the mouse. @param {Page} page @param {any} go */
async function pressAgain(page, go) {
  await go.focus();
  await page.keyboard.press('Enter');
  // Playwright waits for an aria-disabled button to turn on unless forced.
  await go.click({ force: true });
}

/** The confirm opened again is held as it opens, in Delete project’s own words. @param {any} go */
async function heldAsItOpens(go) {
  await expect.soft(go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
  await expect.soft(go, 'in its own words').toHaveText('Delete project');
}

test('#2835 Delete project: Escape, the confirm opened again and pressed while the delete is on its way: one request, and its answer closes the confirm open', async ({
  page,
}) => {
  const { id, deletes, confirm, openConfirm } = await start(page, 'Twice');
  const step = await press(page, await openConfirm());
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  const again = await openConfirm();
  await heldAsItOpens(again);
  await pressAgain(page, again);
  expect(await deletes(), 'one delete for the project').toBe(1);
  step.release();
  await expect(confirm, 'its answer closes the confirm open').toBeHidden();
  await releaseEvent(page, 'remove');
  await expect(page.locator('#live')).toHaveText('Deleted the project “Twice”');
  expect(app.store.state.projects[id], 'the project goes').toBeUndefined();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete the project' }), 'nothing failed').toHaveCount(0);
  expect(await deletes(), 'still one, once it’s done').toBe(1);
});

test('#2835 Delete project: Settings closed and opened again while the delete is on its way, the confirm opened and pressed: one request', async ({ page }) => {
  const { id, deletes, settings, openSettings, confirm, openConfirm } = await start(page, 'Reopened');
  const step = await press(page, await openConfirm());
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await openSettings();
  const again = await openConfirm();
  await heldAsItOpens(again);
  await pressAgain(page, again);
  expect(await deletes(), 'one delete for the project').toBe(1);
  step.release();
  await expect(confirm).toBeHidden();
  await releaseEvent(page, 'remove');
  await expect(page.locator('#live')).toHaveText('Deleted the project “Reopened”');
  expect(app.store.state.projects[id]).toBeUndefined();
});

test('#2835 Delete project: refused after Escape, the confirm opened again meanwhile: the refusal closes it, says why, and the next delete goes through', async ({
  page,
}) => {
  allowPageError(page, /status of 409/);
  const { id, deletes, confirm, openConfirm } = await start(page, 'Refused');
  const step = await press(page, await openConfirm(), { refuse: REFUSAL });
  await page.keyboard.press('Escape');
  const again = await openConfirm();
  await heldAsItOpens(again);
  await pressAgain(page, again);
  expect(await deletes(), 'nothing more while it’s on its way').toBe(1);
  step.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete the project' })).toContainText('Refused for this test.');
  await expect(confirm, 'the refusal closes the confirm open').toBeHidden();
  expect(app.store.state.projects[id], 'the project stays').toBeTruthy();
  const next = await openConfirm();
  await expect(next, 'on again').not.toHaveAttribute('aria-disabled', 'true');
  await next.click();
  await releaseEvent(page, 'remove');
  await expect(page.locator('#live')).toHaveText('Deleted the project “Refused”');
  expect(await deletes(), 'the refused one and the next').toBe(2);
  expect(app.store.state.projects[id], 'the project goes').toBeUndefined();
});

test('#2835 Delete project: lost before the server had it, the confirm opened again meanwhile: it says so, and the next delete goes through', async ({
  page,
}) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
  const { id, deletes, confirm, openConfirm } = await start(page, 'Lost');
  const step = await press(page, await openConfirm(), { fail: true });
  await page.keyboard.press('Escape');
  const again = await openConfirm();
  await heldAsItOpens(again);
  await pressAgain(page, again);
  expect(await deletes(), 'nothing more while it’s on its way').toBe(1);
  step.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete the project' })).toBeVisible();
  await expect(confirm).toBeHidden();
  expect(app.store.state.projects[id], 'the project stays').toBeTruthy();
  const next = await openConfirm();
  await expect(next, 'on again').not.toHaveAttribute('aria-disabled', 'true');
  await next.click();
  await releaseEvent(page, 'remove');
  await expect(page.locator('#live')).toHaveText('Deleted the project “Lost”');
  expect(await deletes()).toBe(2);
});

test('#2835 Delete project: a delete that never answers, the confirm opened again past press-once’s 10 s and pressed: one request', async ({ page }) => {
  await page.clock.install();
  const { deletes, confirm, openConfirm } = await start(page, 'Silent');
  await press(page, await openConfirm());
  // press-once.mjs frees a pressed control after HOLD_MS (10 s); the project’s step holds until it’s answered.
  await page.clock.fastForward(11_000);
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  const again = await openConfirm();
  await heldAsItOpens(again);
  await pressAgain(page, again);
  expect(await deletes(), 'one delete').toBe(1);
});

test('#2835 Delete project: another page deletes the project while this page’s delete is on its way: the confirm opened again sends nothing, and closes', async ({
  page,
}) => {
  allowPageError(page, /status of 404/);
  const { id, deletes, confirm, openConfirm } = await start(page, 'Elsewhere');
  /** @type {() => void} */
  let go = () => {};
  const gate = new Promise((r) => (go = () => r(undefined)));
  /** @type {() => void} */
  let reached = () => {};
  const held = new Promise((r) => (reached = () => r(undefined)));
  // Held before the server has it, so the other page’s delete comes first.
  await page.route('**/api/projects/*', async (route) => {
    if (!isDelete(route.request())) return route.fallback();
    reached();
    await gate;
    return route.fallback();
  });
  const first = await openConfirm();
  await first.focus();
  await page.keyboard.press('Enter');
  await held;
  await page.keyboard.press('Escape');
  const again = await openConfirm();
  await heldAsItOpens(again);
  app.rt.store.emit('remove', { kind: 'project', id });
  await pressAgain(page, again);
  expect(await deletes(), 'one delete from this page').toBe(1);
  go();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete the project' })).toContainText('may have been deleted');
  await expect(confirm, 'its answer closes the confirm open').toBeHidden();
  expect(await deletes(), 'still one').toBe(1);
});
