// What a Settings save loses of the person’s work (#2794), on every tab, held to one rule: a save sends only the fields
// whose value differs from what the form started from, and nothing but the person changes a field’s value. So another
// page’s change to a field the person didn’t touch isn’t put back, and raises no notice, since nothing of theirs is at
// stake; typing more while a save is on its way stays; and a refusal leaves the editor as the person was shown it.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('settings-kept-2794'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const A = 'alpha.example.com';
const LABEL = 'Temporary agents at work at once';
const NODE = 'Node’s path';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };
const ANOTHER = /another page/i;

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

const save = (/** @type {Locator} */ settings) => settings.getByRole('button', { name: 'Save', exact: true });
const said = (/** @type {Page} */ page, /** @type {string} */ text) => page.getByRole('status').filter({ hasText: text });
const atOnce = (/** @type {Page} */ page) => card(page, A).getByRole('spinbutton', { name: LABEL, exact: true });
const nodePath = (/** @type {Page} */ page) => card(page, A).getByRole('textbox', { name: NODE, exact: true });

/** Settings opened on a tab, once the page has heard everything. @param {Page} page @param {string} tab @param {string | null} [id] */
async function openOn(page, tab, id = null) {
  await page.goto(`${app.origin}/`);
  await synced(page, app);
  await page.evaluate(([tab, id]) => import('/app/js/sheets.mjs').then((m) => m.openSettings(tab ?? undefined, id)), [tab, id]);
  return page.getByRole('dialog', { name: 'Settings' });
}

/** Alpha with its editor open, and the page holding what’s stored. @param {Page} page */
async function editing(page) {
  const a = freshHost(app, fake, A);
  fake.set(a, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  return { a, settings };
}

/** Another page’s change to a host’s settings. @param {string} id @param {Record<string, unknown>} change */
const otherPageSets = (id, change) => {
  const host = app.store.state.hosts[id];
  app.store.emit('host', { ...host, settings: { ...host.settings, ...change } });
};

/** A room of its own. */
function room() {
  const title = `Room ${Date.now()}`;
  app.rt.createThread({ projectId: Object.values(app.store.state.projects)[0].id, title, personaIds: [] });
  return { title, id: Object.values(app.store.state.threads).find((t) => t.title === title).id };
}

/** The project every page here starts with. */
const project = () => Object.values(app.store.state.projects)[0];

/** The one looking, as stored, once they’ve saved a profile. */
const me = () => Object.values(app.store.state.people)[0];

// ── Another page’s change isn’t put back ─────────────────────────────────────────────────────────

test('#2794 Profile: saving the name keeps the pronouns another page saved while the tab was open', async ({ page }) => {
  const settings = await openOn(page, 'profile');
  await settings.getByRole('textbox', { name: 'Name' }).fill('Ada');
  await settings.getByRole('textbox', { name: 'Pronouns' }).fill('she/her');
  await settings.getByRole('button', { name: 'Save profile' }).click();
  await expect.poll(() => me()?.profile?.pronouns, { message: 'the first save lands' }).toBe('she/her');
  app.store.emit('person', { ...me(), profile: { ...me().profile, pronouns: 'they/them' } });
  await synced(page, app);
  await expect.soft(settings, 'no notice on a field the person didn’t touch').not.toContainText(ANOTHER);
  await expect.soft(settings.getByRole('textbox', { name: 'Pronouns' }), 'and keeps what it showed').toHaveValue('she/her');
  await settings.getByRole('textbox', { name: 'Name' }).fill('Ada L');
  await settings.getByRole('button', { name: 'Save profile' }).click();
  await expect.poll(() => me().profile.name, { message: 'the name is saved' }).toBe('Ada L');
  expect(me().profile.pronouns, 'the other page’s pronouns stay').toBe('they/them');
});

test('#2794 Personas: saving what it does keeps the instructions another page saved while the form was open', async ({ page }) => {
  const p = app.rt.createPersona({ handle: `kept-${Date.now()}`, description: 'Old words', instructions: 'Old instructions' });
  const settings = await openOn(page, 'personas', p.id);
  app.rt.updatePersona(p.id, { instructions: 'Theirs' });
  await synced(page, app);
  await expect.soft(settings, 'no notice on a field the person didn’t touch').not.toContainText(ANOTHER);
  await settings.getByRole('textbox', { name: 'What it does' }).fill('Mine');
  await save(settings).click();
  await expect.poll(() => app.store.state.personas[p.id].description, { message: 'the words are saved' }).toBe('Mine');
  expect(app.store.state.personas[p.id].instructions, 'the other page’s instructions stay').toBe('Theirs');
});

test('#2794 Rooms: Save with the title untouched keeps the title another page saved while the form was open', async ({ page }) => {
  const { id } = room();
  const settings = await openOn(page, 'rooms', id);
  app.rt.threads.rename(id, 'Theirs');
  await synced(page, app);
  await expect.soft(settings, 'no notice on a title the person didn’t touch').not.toContainText(ANOTHER);
  await save(settings).click();
  await expect(settings, 'Save is done').toBeHidden();
  await synced(page, app);
  expect(app.store.state.threads[id].title, 'the other page’s title stays').toBe('Theirs');
});

test('#2794 Projects: Save with the repository untouched keeps the one another page saved while the form was open', async ({ page }) => {
  const pr = project();
  const settings = await openOn(page, 'projects');
  await settings.getByRole('option').filter({ hasText: pr.name }).dblclick();
  const theirs = 'https://example.com/theirs.git';
  app.store.emit('project', { ...app.store.state.projects[pr.id], pushUrl: theirs });
  await synced(page, app);
  await expect.soft(settings, 'no notice on a repository the person didn’t touch').not.toContainText(ANOTHER);
  await save(settings).click();
  await expect(settings.getByRole('textbox', { name: 'Repository to push to' }), 'Save is done').toBeHidden();
  await synced(page, app);
  expect(app.store.state.projects[pr.id].pushUrl, 'the other page’s repository stays').toBe(theirs);
});

test('#2794 Hosts: saving one setting keeps a setting another page saved while the editor was open', async ({ page }) => {
  const { a, settings } = await editing(page);
  otherPageSets(a, { nodePath: '/opt/theirs/bin/node' });
  await synced(page, app);
  await expect.soft(card(page, A), 'no notice on a field the person didn’t touch').not.toContainText(ANOTHER);
  await atOnce(page).fill('12');
  await save(settings).click();
  await expect(atOnce(page), 'the save closes the editor').toBeHidden();
  await expect.poll(() => app.store.state.hosts[a].settings.helpersAtOnce, { message: 'the 12 is saved' }).toBe(12);
  expect(app.store.state.hosts[a].settings.nodePath, 'the other page’s path stays').toBe('/opt/theirs/bin/node');
});

test('#2794 Hosts: saving one setting keeps a project folder another page saved while the editor was open', async ({ page }) => {
  const { a, settings } = await editing(page);
  const pr = project();
  app.store.emit('project', { ...app.store.state.projects[pr.id], hostFolders: { [a]: '/srv/theirs' } });
  await synced(page, app);
  await expect.soft(card(page, A), 'no notice on a folder the person didn’t touch').not.toContainText(ANOTHER);
  await atOnce(page).fill('12');
  await save(settings).click();
  await expect(atOnce(page), 'the save closes the editor').toBeHidden();
  await expect.poll(() => app.store.state.hosts[a].settings.helpersAtOnce, { message: 'the 12 is saved' }).toBe(12);
  await synced(page, app);
  expect(app.store.state.projects[pr.id].hostFolders?.[a], 'the other page’s folder stays').toBe('/srv/theirs');
});

// ── Typing more while a save is on its way stays ─────────────────────────────────────────────────

test('#2794 Profile: what’s typed while its save is on its way stays when the answer lands', async ({ page }) => {
  const settings = await openOn(page, 'profile');
  const answer = await holdAnswers(page, '**/api/me', (r) => r.method() === 'PUT');
  await settings.getByRole('textbox', { name: 'Name' }).fill('Grace');
  await settings.getByRole('button', { name: 'Save profile' }).click();
  await answer.fetched;
  const pronouns = settings.getByRole('textbox', { name: 'Pronouns' });
  await pronouns.fill('she/they');
  answer.release();
  await expect(said(page, 'Profile saved')).toBeVisible();
  await synced(page, app);
  await expect(pronouns, 'the pronouns typed meanwhile stay').toHaveValue('she/they');
});

test('#2794 Personas: what’s typed while its save is on its way stays, in the form, when the answer lands', async ({ page }) => {
  const p = app.rt.createPersona({ handle: `more-${Date.now()}`, description: 'Old words' });
  const settings = await openOn(page, 'personas', p.id);
  const answer = await holdAnswers(page, '**/api/personas/*', (r) => r.method() === 'PATCH');
  await settings.getByRole('textbox', { name: 'What it does' }).fill('First save');
  await save(settings).click();
  await answer.fetched;
  const ins = settings.getByRole('textbox', { name: 'Instructions' });
  await ins.fill('Typed after Save');
  answer.release();
  await expect(said(page, `Saved ${p.handle}`)).toBeVisible();
  await synced(page, app);
  await expect(ins, 'the form stays, with what was typed meanwhile').toHaveValue('Typed after Save');
});

test('#2794 Rooms: more of the title typed while its save is on its way stays when the answer lands', async ({ page }) => {
  const { id } = room();
  const settings = await openOn(page, 'rooms', id);
  const answer = await holdAnswers(page, '**/api/threads/*', (r) => r.method() === 'PATCH');
  const title = settings.getByRole('textbox', { name: 'Title' });
  await title.fill('First');
  await save(settings).click();
  await answer.fetched;
  await title.fill('First and more');
  answer.release();
  await expect(said(page, 'Saved')).toBeVisible();
  await synced(page, app);
  await expect(title, 'the form stays, with the longer title').toHaveValue('First and more');
});

test('#2794 Projects: a repository typed while its save is on its way stays when the answer lands', async ({ page }) => {
  const pr = project();
  const settings = await openOn(page, 'projects');
  await settings.getByRole('option').filter({ hasText: pr.name }).dblclick();
  const answer = await holdAnswers(page, `**/api/projects/${pr.id}/push-url`, (r) => r.method() === 'PUT');
  const url = settings.getByRole('textbox', { name: 'Repository to push to' });
  await url.fill('https://example.com/first.git');
  await save(settings).click();
  await answer.fetched;
  await url.fill('https://example.com/second.git');
  answer.release();
  await expect(said(page, 'Pushes you ask for go to')).toBeVisible();
  await synced(page, app);
  await expect(url, 'the form stays, with the second repository').toHaveValue('https://example.com/second.git');
});

test('#2794 Hosts: a field typed in while the host’s save is on its way stays when the answer lands', async ({ page }) => {
  const { a, settings } = await editing(page);
  const answer = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH');
  await atOnce(page).fill('12');
  await save(settings).click();
  await answer.fetched;
  await nodePath(page).fill('/opt/mine/bin/node');
  answer.release();
  await expect(said(page, `Saved ${A}`)).toBeVisible();
  await synced(page, app);
  await expect(nodePath(page), 'the editor stays, with the path typed meanwhile').toHaveValue('/opt/mine/bin/node');
});

// ── A refusal changes no value the person was shown ──────────────────────────────────────────────

// Item 3, as the person directing the room decided: a field the person didn’t touch keeps the value they were shown,
// so the draft doesn’t change by itself. It isn’t sent, so saving doesn’t undo the other change, and the editor raises
// no notice about it (the rule as amended).
test('#2794 a refusal keeps a field the person didn’t touch as shown, with no notice about it', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const a = freshHost(app, fake, A);
  otherPageSets(a, { nodePath: '/usr/local/bin/node' });
  fake.set(a, { state: 'disconnected' });
  const settings = await openHosts(page, app);
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await atOnce(page).fill('12');
  await atOnce(page).press('Tab');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await save(settings).click();
  await patch.fetched;
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await expect(nodePath(page), 'the editor opened again shows the stored path').toHaveValue('/usr/local/bin/node');
  otherPageSets(a, { nodePath: '/opt/other/bin/node' });
  await synced(page, app);
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the refusal shows in the editor').toContainText('Refused for this test.');
  await expect.soft(nodePath(page), 'the untouched path stays as shown').toHaveValue('/usr/local/bin/node');
  await expect.soft(card(page, A), 'with no notice about it').not.toContainText(ANOTHER);
});

// A value the refused save sent, in the editor opened again: it goes back to the stored one, as #2766’s “a refused
// duration goes back to the stored one in the editor opened again” has it, and the refusal names the value that
// wasn’t saved, so nothing the person entered is lost from sight (the lead’s call on #2794).
test('#2794 a refused value goes back to the stored one in the editor opened again, and the refusal names it', async ({ page }) => {
  allowPageError(page, /status of 409/);
  const { a, settings } = await editing(page);
  const stored = await atOnce(page).inputValue();
  await atOnce(page).fill('12');
  const patch = await holdAnswers(page, `**/api/hosts/${a}`, (r) => r.method() === 'PATCH', { refuse: REFUSAL });
  await save(settings).click();
  await patch.fetched;
  await settings.getByRole('button', { name: 'Cancel' }).click();
  await settings.getByRole('button', { name: `Edit settings for ${A}` }).click();
  await expect(atOnce(page), 'the editor opened again shows what’s being saved').toHaveValue('12');
  patch.release();
  await expect(page.locator(`#ho-${a}-form-err`), 'the refusal names the 12').toHaveText('12 wasn’t saved: Refused for this test.');
  await expect(atOnce(page), 'the refused 12 goes back to the stored value').toHaveValue(stored);
});
