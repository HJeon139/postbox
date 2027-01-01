// What a Settings save’s answer may do once the person has moved on (#2794), held to one rule: an answer acts only on
// the form it was sent from, and moves focus only when focus is in that form; a save that’s refused puts a control
// that saves as it’s turned back to what’s stored, and says why. So another persona’s, project’s or room’s form stays
// open, focus stays where the person put it, and a failed switch doesn’t show what wasn’t saved.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents } from './hold-threads.mjs';
import { allowPageError, failOnPageErrors, frames, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('settings-answers-2794');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const REFUSAL = { status: 422, json: { error: 'Refused for this test.' } };

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

const save = (/** @type {Locator} */ settings) => settings.getByRole('button', { name: 'Save', exact: true });
const said = (/** @type {Page} */ page, /** @type {string} */ text) => page.getByRole('status').filter({ hasText: text });
const row = (/** @type {Locator} */ settings, /** @type {string} */ name) => settings.getByRole('option').filter({ hasText: name });

/** Settings opened on a tab, once the page has heard everything. @param {Page} page @param {string} tab @param {string | null} [id] */
async function openOn(page, tab, id = null) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(([tab, id]) => import('/app/js/sheets.mjs').then((m) => m.openSettings(tab ?? undefined, id)), [tab, id]);
  return page.getByRole('dialog', { name: 'Settings' });
}

/** A room of its own. @param {string} title */
function room(title) {
  app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title, personaIds: [] });
  return Object.values(app.store.state.threads).find((t) => t.title === title).id;
}

// ── An answer acts only on the form it was sent from ─────────────────────────────────────────────

test('#2794 a persona’s late answer leaves another persona’s form open, with what’s typed there', async ({ page }) => {
  const a = app.rt.createPersona({ handle: `first-${Date.now()}` });
  const b = app.rt.createPersona({ handle: `second-${Date.now()}` });
  const settings = await openOn(page, 'personas', a.id);
  const answer = await holdAnswers(page, '**/api/personas/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('textbox', { name: 'What it does' }).fill('A’s words');
  await save(settings).click();
  await answer.fetched;
  await settings.getByRole('button', { name: 'All personas' }).click();
  await row(settings, b.handle).dblclick();
  const does = settings.getByRole('textbox', { name: 'What it does' });
  await does.fill('B typing');
  answer.release();
  await expect(said(page, `Saved ${a.handle}`)).toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect(does, 'B’s form stays, with what’s typed there').toHaveValue('B typing');
});

test('#2794 a project’s late answer leaves another project’s form open, with what’s typed there', async ({ page }) => {
  const stamp = Date.now();
  app.store.emit('project', { id: `pr_a${stamp}`, name: `Alpha ${stamp}`, folder: app.root });
  app.store.emit('project', { id: `pr_b${stamp}`, name: `Beta ${stamp}`, folder: app.root });
  const settings = await openOn(page, 'projects');
  await row(settings, `Alpha ${stamp}`).dblclick();
  const answer = await holdAnswers(page, `**/api/projects/pr_a${stamp}/push-url`, (r) => r.method() === 'PUT');
  const url = settings.getByRole('textbox', { name: 'Repository to push to' });
  await url.fill('https://example.com/alpha.git');
  await save(settings).click();
  await answer.fetched;
  await settings.getByRole('button', { name: 'All projects' }).click();
  await row(settings, `Beta ${stamp}`).dblclick();
  await url.fill('https://example.com/beta.git');
  answer.release();
  await expect(said(page, 'Pushes you ask for go to https://example.com/alpha.git')).toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect(url, 'Beta’s form stays, with what’s typed there').toHaveValue('https://example.com/beta.git');
});

test('#2794 a room’s late answer leaves another room’s form open, with what’s typed there', async ({ page }) => {
  const stamp = Date.now();
  room(`Alpha room ${stamp}`);
  room(`Beta room ${stamp}`);
  const settings = await openOn(page, 'rooms');
  await row(settings, `Alpha room ${stamp}`).dblclick();
  const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH');
  const title = settings.getByRole('textbox', { name: 'Title' });
  await title.fill(`Alpha renamed ${stamp}`);
  await save(settings).click();
  await answer.fetched;
  await settings.getByRole('button', { name: 'All rooms' }).click();
  await row(settings, `Beta room ${stamp}`).dblclick();
  await title.fill(`Beta typing ${stamp}`);
  answer.release();
  await expect(said(page, `Saved Alpha renamed ${stamp}`)).toBeVisible();
  await expect.poll(() => Object.values(app.store.state.threads).some((t) => t.title === `Alpha renamed ${stamp}`)).toBe(true);
  await synced(page, app);
  await frames(page);
  await expect(title, 'Beta’s form stays, with what’s typed there').toHaveValue(`Beta typing ${stamp}`);
});

test('#2794 a persona’s late answer leaves focus where the person put it on the list', async ({ page }) => {
  const p = app.rt.createPersona({ handle: `focus-${Date.now()}` });
  const settings = await openOn(page, 'personas', p.id);
  const answer = await holdAnswers(page, '**/api/personas/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('textbox', { name: 'What it does' }).fill('Saved late');
  await save(settings).click();
  await answer.fetched;
  // Back on the list, with the persona picked, as its Edit button leaves it, then on to the tab.
  await settings.getByRole('button', { name: 'All personas' }).click();
  await row(settings, p.handle).click();
  await expect(settings.locator(`#pe-edit-${p.id}`)).toBeVisible();
  const tab = settings.getByRole('tab', { name: 'Personas' });
  await tab.focus();
  answer.release();
  await expect(said(page, `Saved ${p.handle}`)).toBeVisible();
  await frames(page);
  await expect(tab, 'focus stays on the tab the person moved it to').toBeFocused();
});

// #2794 item 5: an answer in a later visit of the tab cleared which room the form is open on but skipped the repaint,
// so the form opened again in that visit gave way to the list at its next repaint.
test('#2794 a room’s save answered in a later visit of Rooms leaves the form open there through its next repaint', async ({ page }) => {
  const title = `Room ${Date.now()}`;
  room(title);
  const persona = app.rt.createPersona({ handle: `joiner-${Date.now()}` });
  const settings = await openOn(page, 'rooms');
  await row(settings, title).click();
  await settings.getByRole('button', { name: `Edit ${title}`, exact: true }).click();
  const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('textbox', { name: 'Title' }).fill('Renamed late');
  await save(settings).click();
  await answer.fetched;

  await settings.getByRole('tab', { name: 'Backends' }).click();
  await settings.getByRole('tab', { name: 'Rooms' }).click();
  const form = settings.getByRole('textbox', { name: 'Title' });
  await expect(form, 'coming back to Rooms shows the room’s form').toBeVisible();
  answer.release();
  await expect(said(page, 'Saved Renamed late'), 'the answer has been handled').toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect.soft(form, 'the form stays open').toBeVisible();

  // Adding a member repaints the tab.
  await settings.locator('#rm-add').click();
  await page.getByRole('menuitem', { name: `@${persona.handle}` }).click();
  await expect(said(page, `Added @${persona.handle}`), 'the member is added').toBeVisible();
  await synced(page, app);
  await frames(page);
  await expect(form, 'and stays open through the repaint that adds the member').toBeVisible();
});

// ── A switch whose save is refused goes back, and says why ───────────────────────────────────────

test('#2794 “Suggest my next reply” turned off and refused goes back on, and says why', async ({ page }) => {
  allowPageError(page, /status of 422/);
  const settings = await openOn(page, 'appearance');
  const box = settings.getByRole('checkbox', { name: 'Suggest my next reply' });
  await expect(box).toHaveAttribute('aria-checked', 'true');
  const answer = await holdAnswers(page, '**/api/settings', (r) => r.method() === 'PUT', { refuse: REFUSAL });
  await box.click();
  await answer.fetched;
  answer.release();
  await expect(page.getByText('Refused for this test.'), 'the refusal shows, in the tab or a toast').not.toHaveCount(0);
  await expect(box, 'the box shows what’s stored: on').toHaveAttribute('aria-checked', 'true');
  expect(app.store.state.settings.suggestions, 'which is on').not.toBe(false);
});

test('#2794 a mode picked and refused goes back to the stored one, and says why', async ({ page }) => {
  allowPageError(page, /status of 422/);
  const settings = await openOn(page, 'appearance');
  const stored = settings.getByRole('radio', { name: 'System' });
  await expect(stored).toHaveAttribute('aria-checked', 'true');
  const answer = await holdAnswers(page, '**/api/settings', (r) => r.method() === 'PUT', { refuse: REFUSAL });
  await settings.getByRole('radio', { name: 'Dark' }).click();
  await answer.fetched;
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t change the mode' }), 'the refusal shows').toBeVisible();
  await expect(stored, 'the mode shows what’s stored: System').toHaveAttribute('aria-checked', 'true');
});

// #2794 item 6’s case on Appearance: an answer went into the page’s settings while the stream hadn’t brought its
// event, by the stream’s place only, so two saves answered out of order put the older value back.
test('#2794 an older mode’s answer arriving after a newer one’s doesn’t put the older mode back', async ({ page }) => {
  await holdStreamEvents(page);
  const settings = await openOn(page, 'appearance');
  await holdEvent(page, 'settings');
  /** @type {{ handled: Promise<void>, done: () => void, answer: () => void, back: Promise<void>, sent: Promise<void> }[]} */
  const steps = [0, 1].map(() => {
    const s = /** @type {any} */ ({});
    s.handled = new Promise((r) => (s.done = r));
    s.back = new Promise((r) => (s.answer = r));
    s.sent = new Promise((r) => (s.fulfilled = r));
    return s;
  });
  let n = 0;
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const s = /** @type {any} */ (steps[n++]);
    const response = await route.fetch();
    s.done();
    await s.back;
    await route.fulfill({ response });
    s.fulfilled();
  });
  const theme = () => page.evaluate(() => import('/app/js/client.mjs').then((m) => m.S().settings.theme));
  await settings.getByRole('radio', { name: 'Dark' }).click();
  await steps[0].handled;
  await settings.getByRole('radio', { name: 'Light' }).click();
  await steps[1].handled;
  steps[1].answer();
  await expect.poll(theme, { message: 'the newer save’s answer shows Light' }).toBe('light');
  steps[0].answer();
  await steps[0].sent;
  await frames(page);
  expect(await theme(), 'the older answer leaves Light').toBe('light');
  await expect(settings.getByRole('radio', { name: 'Light' }), 'and Light stays picked').toHaveAttribute('aria-checked', 'true');
});

test('#2794 a room’s stand-in turned on and refused goes back off', async ({ page }) => {
  allowPageError(page, /status of 422/);
  const id = room(`Stand-in ${Date.now()}`);
  const settings = await openOn(page, 'rooms', id);
  const box = settings.getByRole('checkbox', { name: 'Stand in for me after an hour away' });
  await expect(box).toHaveAttribute('aria-checked', 'false');
  const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await box.click();
  await answer.fetched;
  answer.release();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t change the stand-in' }), 'the refusal shows').toBeVisible();
  await expect(box, 'the box shows what’s stored: off').toHaveAttribute('aria-checked', 'false');
});

// Backends’ number: an older answer arriving after a newer one set what the field falls back to, so focusing the field
// and leaving it unedited put the older number back while the page and the server held the newer one.
test('#2794 Backends’ number: an older answer after a newer one leaves the newer number in the field', async ({ page }) => {
  await holdStreamEvents(page);
  const settings = await openOn(page, 'connect');
  await holdEvent(page, 'settings');
  /** @type {{ handled: Promise<void>, answer: () => void, sent: Promise<void> }[]} */
  const steps = [0, 1].map(() => {
    const s = /** @type {any} */ ({});
    s.handled = new Promise((r) => (s.done = r));
    s.back = new Promise((r) => (s.answer = r));
    s.sent = new Promise((r) => (s.fulfilled = r));
    return s;
  });
  let n = 0;
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const s = /** @type {any} */ (steps[n++]);
    const response = await route.fetch();
    s.done();
    await s.back;
    await route.fulfill({ response });
    s.fulfilled();
  });
  const input = settings.getByRole('spinbutton', { name: 'Temporary agents at work at once' });
  for (const [i, v] of ['3', '5'].entries()) {
    await input.fill(v);
    await input.press('Tab');
    await steps[i].handled;
  }
  steps[1].answer();
  await steps[1].sent;
  steps[0].answer();
  await steps[0].sent;
  await frames(page);
  await input.focus();
  await input.blur();
  await frames(page);
  const held = await page.evaluate(() => import('/app/js/client.mjs').then((m) => m.S().settings.helpersAtOnce));
  expect.soft(held, 'the page holds the newer number').toBe(5);
  await expect(input, 'and so does the field').toHaveValue('5');
});
