// A project’s delete holds its step until the page has heard the project go (#2843, cases 1 and 2): before, a confirm
// opened again in between sent a second DELETE, which failed with 404, and Settings opened again drew the row, which
// stayed and whose − threw. Also the delete lost, the project made again under the same name, an ordinary delete, and
// another page’s delete redrawing the list without losing a press.

import { expect, test } from '@playwright/test';
import { countWrites, writesSent } from './count-writes.mjs';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('project-delete-heard-2843');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 800 } });

/** @typedef {import('@playwright/test').Page} Page */

const isDelete = (/** @type {import('@playwright/test').Request} */ r) => r.method() === 'DELETE';
const FAILED = 'Couldn’t delete the project';

/** A project named so, made as another page would make it. Gives its id. @param {string} name */
function made(name) {
  const id = `pr_${name.toLowerCase().replace(/\W/g, '')}${Date.now()}`;
  app.rt.store.emit('project', { id, name, folder: `/tmp/${id}` });
  return id;
}

/**
 * The page with Settings open at Projects, holding the stream’s removals when `held` (released with
 * releaseEvent(page, 'remove')). Gives how many DELETEs of a project it has sent, and how to open Settings, a
 * project’s row, and its delete confirm, which gives its Delete project.
 * @param {Page} page @param {{ held?: boolean }} [o]
 */
async function start(page, { held = true } = {}) {
  await countWrites(page);
  await holdStreamEvents(page);
  await page.goto(app.origin);
  await synced(page, app);
  if (held) await holdEvent(page, 'remove');
  const deletes = (/** @type {string} */ id) => writesSent(page, new RegExp(`^DELETE /api/projects/${id}$`));
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const openSettings = async () => {
    await page.locator('header.topbar').getByRole('button', { name: 'Settings', exact: true }).click();
    await settings.getByRole('tab', { name: 'Projects' }).click();
  };
  const row = (/** @type {string} */ name) => settings.locator('li.project-row', { hasText: name });
  const confirm = (/** @type {string} */ name) => page.getByRole('alertdialog', { name: `Delete the project “${name}”?` });
  const openConfirm = async (/** @type {string} */ name) => {
    await row(name).click();
    await settings.getByRole('button', { name: `Delete project ${name}…` }).click();
    await expect(confirm(name)).toBeVisible();
    return confirm(name).getByRole('button', { name: 'Delete project', exact: true });
  };
  await openSettings();
  return { deletes, settings, openSettings, row, confirm, openConfirm };
}

/** Presses Delete project with Enter, the first DELETE’s answer held as `o` says. @param {Page} page @param {any} go @param {object} [o] */
async function press(page, go, o = {}) {
  let n = 0;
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

const failed = (/** @type {Page} */ page) => page.getByRole('alert').filter({ hasText: FAILED });

test('#2843 case 1: Delete project answered, its removal not heard yet: the confirm opened again waits, sends nothing, and the row goes once it’s heard', async ({
  page,
}) => {
  const name = 'Answered';
  const id = made(name);
  const { deletes, row, confirm, openConfirm } = await start(page);
  const step = await press(page, await openConfirm(name));
  step.release();
  await expect(confirm(name), 'the answer closes the confirm').toBeHidden();
  expect(app.store.state.projects[id], 'the server has deleted it').toBeUndefined();
  await expect(row(name), 'its row stays until the removal is heard').toBeVisible();
  const again = await openConfirm(name);
  await expect.soft(again, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
  await expect.soft(again, 'in its own words').toHaveText('Delete project');
  await pressAgain(page, again);
  expect(await deletes(id), 'one delete for the project').toBe(1);
  await releaseEvent(page, 'remove');
  await expect(page.locator('#live')).toHaveText(`Deleted the project “${name}”`);
  await expect(confirm(name), 'the confirm opened again closes once it’s heard').toBeHidden();
  await expect(row(name), 'its row goes').toHaveCount(0);
  await expect(failed(page), 'nothing failed').toHaveCount(0);
  expect(await deletes(id), 'still one').toBe(1);
});

test('#2843 case 1, lost: Delete project lost before the server had it: the confirm opened again turns on, and its press deletes', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
  const name = 'Lost one';
  const id = made(name);
  const { deletes, row, confirm, openConfirm } = await start(page, { held: false });
  const step = await press(page, await openConfirm(name), { fail: true });
  step.release();
  await expect(failed(page)).toBeVisible();
  await expect(confirm(name)).toBeHidden();
  expect(app.store.state.projects[id], 'the project stays').toBeTruthy();
  const next = await openConfirm(name);
  await expect(next, 'on again').not.toHaveAttribute('aria-disabled', 'true');
  await next.click();
  await expect(page.locator('#live')).toHaveText(`Deleted the project “${name}”`);
  await expect(row(name)).toHaveCount(0);
  expect(await deletes(id), 'the lost one and the next').toBe(2);
});

test('#2843 case 2: Settings closed and opened again before the removal is heard: the row it draws goes once it’s heard, and nothing throws', async ({
  page,
}) => {
  const name = 'Reopened late';
  const id = made(name);
  const { deletes, settings, openSettings, row, confirm, openConfirm } = await start(page);
  const step = await press(page, await openConfirm(name));
  step.release();
  await expect(confirm(name)).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await openSettings();
  await expect(row(name), 'drawn from what the page has heard').toBeVisible();
  await row(name).click();
  await releaseEvent(page, 'remove');
  await expect(page.locator('#live')).toHaveText(`Deleted the project “${name}”`);
  await expect(row(name), 'its row goes from the Settings open now').toHaveCount(0);
  await expect(settings.getByRole('button', { name: `Delete project ${name}…` }), 'and its −').toHaveCount(0);
  await expect(failed(page), 'nothing failed').toHaveCount(0);
  expect(await deletes(id)).toBe(1);
});

test('#2843 case 2, lost: Settings closed and opened again after a lost delete: the row stays, and its − opens a confirm that deletes', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
  const name = 'Reopened lost';
  const id = made(name);
  const { deletes, settings, openSettings, row, openConfirm } = await start(page, { held: false });
  const step = await press(page, await openConfirm(name), { fail: true });
  step.release();
  await expect(failed(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await openSettings();
  const next = await openConfirm(name);
  await expect(next, 'on').not.toHaveAttribute('aria-disabled', 'true');
  await next.click();
  await expect(page.locator('#live')).toHaveText(`Deleted the project “${name}”`);
  await expect(row(name)).toHaveCount(0);
  expect(await deletes(id)).toBe(2);
});

test('#2843 change and back: a project deleted, made again under the same name and deleted too: one delete each, and nothing fails', async ({ page }) => {
  const name = 'Same name';
  const first = made(name);
  const { deletes, settings, openSettings, row, openConfirm } = await start(page, { held: false });
  await (await openConfirm(name)).click();
  await expect(page.locator('#live')).toHaveText(`Deleted the project “${name}”`);
  await expect(row(name)).toHaveCount(0);
  const second = made(name);
  await synced(page, app);
  // Made again by another page: Settings draws it once it’s opened again.
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await openSettings();
  await expect(row(name)).toHaveCount(1);
  await (await openConfirm(name)).click();
  await expect(row(name), 'the second goes').toHaveCount(0);
  expect(app.store.state.projects[second]).toBeUndefined();
  expect(await deletes(first), 'one delete of the first').toBe(1);
  expect(await deletes(second), 'one of the second').toBe(1);
  await expect(failed(page), 'nothing failed').toHaveCount(0);
});

test('#2843 an ordinary delete: one press, the confirm closes, it says so, and the row goes', async ({ page }) => {
  const name = 'Ordinary';
  const id = made(name);
  const { deletes, row, confirm, openConfirm } = await start(page, { held: false });
  await (await openConfirm(name)).click();
  await expect(confirm(name)).toBeHidden();
  await expect(page.locator('#live')).toHaveText(`Deleted the project “${name}”`);
  await expect(row(name)).toHaveCount(0);
  expect(app.store.state.projects[id]).toBeUndefined();
  expect(await deletes(id)).toBe(1);
  await expect(failed(page)).toHaveCount(0);
});

test('#2843 another page deletes a project while focus is on no control in Settings: one mouse press on a tab still opens it', async ({ page }) => {
  made('Another one');
  const id = made('Gone while idle');
  const { settings } = await start(page, { held: false });
  // A press on the title leaves focus on the page, outside every control.
  await settings.getByRole('heading', { name: 'Settings' }).click();
  app.rt.store.emit('remove', { kind: 'project', id });
  await synced(page, app);
  const hosts = settings.getByRole('tab', { name: 'Hosts' });
  await hosts.click();
  await expect(hosts, 'one press opens the tab').toHaveAttribute('aria-selected', 'true', { timeout: 2000 });
});

test('#2843 another page deletes a project while the mouse is down on Edit: the press still opens its form', async ({ page }) => {
  const kept = 'Pressed one';
  made(kept);
  const id = made('Gone mid press');
  const { settings, row } = await start(page, { held: false });
  await row(kept).click();
  const box = await settings.getByRole('button', { name: `Edit ${kept}` }).boundingBox();
  if (!box) throw new Error('Edit isn’t on the page');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  app.rt.store.emit('remove', { kind: 'project', id });
  await synced(page, app);
  await page.mouse.up();
  await expect(settings.getByRole('button', { name: 'All projects' }), 'one press opens its form').toBeVisible({ timeout: 2000 });
  await settings.getByRole('button', { name: 'All projects' }).click();
  await expect(row('Gone mid press'), 'the gone row goes once the press is over').toHaveCount(0);
});
