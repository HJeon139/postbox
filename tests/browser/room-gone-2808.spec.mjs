// A room deleted elsewhere while its form is open in Settings (#2808, case 6): the form says the room is gone, rather
// than staying with its stand-in switch off as if that were what’s stored. Also what can happen in the same window:
// the stand-in click on its way to the server, stored with its answer on its way, no click at all, and the room’s
// removal heard late.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { allowPageError, failOnPageErrors, frames, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('room-gone-2808');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page */

const LABEL = 'Stand in for me after an hour away';

/** A room of its own, with the stand-in off. @param {string} title */
function room(title) {
  app.rt.createThread({ projectId: /** @type {any} */ (Object.values(app.store.state.projects)[0]).id, title, personaIds: [] });
  return /** @type {any} */ (Object.values(app.store.state.threads).find((/** @type {any} */ t) => t.title === title)).id;
}

/** The room’s form in Settings, once the page has heard everything: the dialog and its stand-in switch. @param {Page} page @param {string} id */
async function formOf(page, id) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate((id) => import('/app/js/sheets.mjs').then((m) => m.openSettings('rooms', id)), id);
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const box = settings.getByRole('checkbox', { name: LABEL });
  await expect(box).toHaveAttribute('aria-checked', 'false');
  return { settings, box };
}

/** What the form says once its room is gone. @param {any} settings @param {string} title */
const gone = (settings, title) => settings.getByRole('alert').filter({ hasText: `“${title}” was deleted` });

/**
 * Holds the first PATCH of a room before the server has it (request), or after it stored it (answer), until release().
 * @param {Page} page @param {'request' | 'answer'} where
 */
async function holdPatch(page, where) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => (release = () => r(undefined)));
  /** @type {() => void} */
  let reached = () => {};
  const arrived = new Promise((r) => (reached = () => r(undefined)));
  let n = 0;
  await page.route('**/api/threads/*', async (route) => {
    if (route.request().method() !== 'PATCH' || n++ > 0) return route.fallback();
    if (where === 'request') {
      reached();
      await gate;
      return route.continue();
    }
    const response = await route.fetch();
    reached();
    await gate;
    return route.fulfill({ response });
  });
  return { arrived, release };
}

for (const where of /** @type {const} */ (['request', 'answer']))
  test(`#2808 the room deleted while its stand-in click is on its way (${where === 'request' ? 'to the server' : 'stored, its answer on its way'}): the form says the room is gone`, async ({
    page,
  }) => {
    // The server no longer has the room the click is for.
    if (where === 'request') allowPageError(page, /status of 404/);
    const title = `Gone ${where} ${Date.now()}`;
    const id = room(title);
    const { settings, box } = await formOf(page, id);
    const patch = await holdPatch(page, where);
    await box.click();
    await patch.arrived;
    app.rt.deleteThread(id);
    await synced(page, app);
    await frames(page);
    await expect.soft(gone(settings, title), 'the form says the room is gone').toBeVisible();
    patch.release();
    if (where === 'request')
      await expect(page.getByRole('alert').filter({ hasText: `Couldn’t change the stand-in for ${title}` }), 'the refusal names the room').toBeVisible();
    else await expect.poll(() => page.evaluate(() => document.querySelectorAll('.toast').length)).toBe(0);
    await frames(page);
    await expect(gone(settings, title), 'and still says so').toBeVisible();
  });

test('#2808 the room deleted with its form open and nothing on its way: the form says the room is gone', async ({ page }) => {
  const title = `Gone idle ${Date.now()}`;
  const id = room(title);
  const { settings } = await formOf(page, id);
  await expect(gone(settings, title), 'nothing said while it’s there').toHaveCount(0);
  app.rt.deleteThread(id);
  await synced(page, app);
  await expect(gone(settings, title)).toBeVisible();
  await settings.getByRole('button', { name: 'All rooms' }).click();
  await expect(settings.getByRole('option', { name: title }), 'the list doesn’t have it').toHaveCount(0);
});

test('#2808 the room’s removal heard late, after the click’s answer: the form says the room is gone once it’s heard', async ({ page }) => {
  await holdStreamEvents(page);
  const title = `Gone late ${Date.now()}`;
  const id = room(title);
  const { settings, box } = await formOf(page, id);
  await holdEvent(page, 'remove');
  const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH');
  await box.click();
  await answer.fetched;
  app.rt.deleteThread(id);
  answer.release();
  await expect.poll(() => app.store.state.threads[id], { message: 'gone on the server' }).toBeUndefined();
  await frames(page);
  await expect(gone(settings, title), 'not before the page hears it').toHaveCount(0);
  await releaseEvent(page, 'remove');
  await expect(gone(settings, title)).toBeVisible();
});

// The person deleting the room from its own form (the review of #2834): the stream may bring the room’s removal before
// the delete’s answer, and the delete is theirs, not another page’s, so the form never says it was deleted elsewhere.

const DELETE = (/** @type {import('@playwright/test').Request} */ r) => r.method() === 'DELETE';

/** Its confirm, which calls a room with no agents yet a conversation. @param {string} title */
const confirmName = (title) => new RegExp(`^Delete the (room|conversation) “${title}”\\?$`);

/** Presses Delete… in the room’s form, then Delete room in its confirm. @param {Page} page @param {any} settings @param {string} title */
async function deleteFromForm(page, settings, title) {
  await settings.getByRole('button', { name: `Delete ${title}…` }).click();
  await page
    .getByRole('alertdialog', { name: confirmName(title) })
    .getByRole('button', { name: /^Delete (room|conversation)$/ })
    .click();
}

/** Settings closed, and the page said the room was deleted. @param {Page} page @param {string} title */
async function deletedHere(page, title) {
  await expect(page.locator('#live'), 'the page says it’s deleted').toHaveText(`Deleted “${title}”`);
  await expect(page.getByRole('dialog', { name: 'Settings' }), 'Settings closed').toHaveCount(0);
}

test('#2808 the room deleted from its own form, its removal heard before the delete’s answer: the form never says “deleted elsewhere”', async ({ page }) => {
  const title = `Own ${Date.now()}`;
  const id = room(title);
  const { settings } = await formOf(page, id);
  const answer = await holdAnswers(page, '**/api/threads/*', DELETE);
  await deleteFromForm(page, settings, title);
  await answer.fetched;
  await synced(page, app);
  await frames(page);
  await expect(gone(settings, title), 'not while its own delete is on its way').toHaveCount(0);
  answer.release();
  await deletedHere(page, title);
});

test('#2808 the room’s delete refused: the form doesn’t say it’s gone, and says so once another page deletes it', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const title = `Refused ${Date.now()}`;
  const id = room(title);
  const { settings } = await formOf(page, id);
  const answer = await holdAnswers(page, '**/api/threads/*', DELETE, { refuse: { status: 409, json: { error: 'The room is busy.' } } });
  await deleteFromForm(page, settings, title);
  await answer.fetched;
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete it' }), 'the refusal says so').toBeVisible();
  await expect.soft(gone(settings, title), 'the room is still there').toHaveCount(0);
  await page
    .getByRole('alertdialog', { name: confirmName(title) })
    .getByRole('button', { name: 'Cancel' })
    .click();
  await expect(settings.locator('#rm-title'), 'the form is still open').toBeEditable();
  app.rt.deleteThread(id);
  await synced(page, app);
  await expect(gone(settings, title), 'another page’s delete, once this one was refused').toBeVisible();
});

test('#2808 another page deletes the room while this page’s delete is on its way, and this one’s is refused: the form says it was deleted elsewhere', async ({
  page,
}) => {
  allowPageError(page, /status of 404/);
  const title = `Both ${Date.now()}`;
  const id = room(title);
  const { settings } = await formOf(page, id);
  const answer = await holdAnswers(page, '**/api/threads/*', DELETE, { refuse: { status: 404, json: { error: 'No such conversation.' } } });
  await deleteFromForm(page, settings, title);
  await answer.fetched;
  app.rt.deleteThread(id);
  await synced(page, app);
  await frames(page);
  await expect.soft(gone(settings, title), 'not yet: the delete may be this page’s').toHaveCount(0);
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete it' })).toBeVisible();
  await expect(gone(settings, title), 'the other page deleted it').toBeVisible();
});

test('#2808 the room deleted from its own form, the delete’s answer lost after the server had it: the form never says “deleted elsewhere”, and it’s deleted', async ({
  page,
}) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
  const title = `Lost ${Date.now()}`;
  const id = room(title);
  const { settings } = await formOf(page, id);
  /** @type {() => void} */
  let lose = () => {};
  const gate = new Promise((r) => (lose = () => r(undefined)));
  /** @type {() => void} */
  let reached = () => {};
  const stored = new Promise((r) => (reached = () => r(undefined)));
  await page.route('**/api/threads/*', async (route) => {
    if (!DELETE(route.request())) return route.fallback();
    await route.fetch();
    reached();
    await gate;
    return route.abort('connectionreset');
  });
  await deleteFromForm(page, settings, title);
  await stored;
  await synced(page, app);
  lose();
  await deletedHere(page, title);
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete it' }), 'nothing failed').toHaveCount(0);
});

test('#2808 the room’s delete lost before the server had it: the form doesn’t say it’s gone, and says the delete didn’t go through', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
  const title = `Unsent ${Date.now()}`;
  const id = room(title);
  const { settings } = await formOf(page, id);
  const answer = await holdAnswers(page, '**/api/threads/*', DELETE, { fail: true });
  await deleteFromForm(page, settings, title);
  await answer.fetched;
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t delete it' }), 'the delete didn’t go through').toBeVisible();
  expect(app.store.state.threads[id], 'the room is still there').toBeTruthy();
  await expect(gone(settings, title)).toHaveCount(0);
  await expect(settings.locator('#rm-title'), 'the form is still open').toHaveValue(title);
});
