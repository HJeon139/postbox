// A host’s confirms and card once the host has gone (#2843, case 3): a confirm left open while another page removes
// the host closes once the page hears it, and so does one whose own step is then refused or lost. A removal holds the
// host’s step until the page hears the host go: before, the old card’s Retry now sent a retry that failed with 404.
// Also the answer lost, the host removed and added again, and an ordinary Remove.

import { expect, test } from '@playwright/test';
import { failure } from '../../server/remote/ssh.mjs';
import { countWrites, writesSent } from './count-writes.mjs';
import { holdAnswers } from './hold-answers.mjs';
import { holdEvent, holdStreamEvents, releaseEvent } from './hold-threads.mjs';
import { card, freshHost, openHosts, startHosts } from './hosts.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startHosts>>['app']} */
let app;
/** @type {Awaited<ReturnType<typeof startHosts>>['fake']} */
let fake;
test.beforeAll(async () => {
  ({ app, fake } = await startHosts('hosts-gone-2843'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page */

const NAME = 'gone.example.com';
const STEPS = /^(POST \/api\/hosts\/[^/]+\/(install|retry)|DELETE \/api\/hosts\/[^/]+)$/;
const REMOVES = /^DELETE \/api\/hosts\/[^/]+$/;
const RETRIES = /^POST \/api\/hosts\/[^/]+\/retry$/;

/** The host’s confirms: how its host starts, the button that opens it, its title and its action. */
const CONFIRMS = /** @type {const} */ ([
  { kind: 'remove', opener: `Remove ${NAME}`, title: `Remove ${NAME}?`, id: '#ho-remove-go' },
  { kind: 'install', opener: 'Install…', title: `Install Postbox on ${NAME}?`, id: '#ho-install-go' },
  { kind: 'takeover', opener: 'Take over…', title: `Take over ${NAME}?`, id: '#ho-takeover-go' },
]);
const [REMOVE] = CONFIRMS;

/** Sets the host as each confirm needs it: not installed for Install, busy for Take over, connected for Remove. @param {string} id @param {string} kind */
function arrange(id, kind) {
  if (kind === 'install') return fake.set(id, { state: 'not-installed' });
  if (kind === 'remove') return fake.set(id, { state: 'connected', lastHeard: Date.now() });
  const busy = failure('busy', NAME, { why: 'Another Postbox is attached.' });
  fake.set(id, { state: 'failed', failure: { kind: 'busy', message: busy.message, next: busy.next, retry: false } });
}

/** Sets the host where its card offers Retry now, or Reconnect for a sign-in it needs. @param {string} id @param {'Retry now' | 'Reconnect'} label */
function offerRetry(id, label) {
  if (label === 'Retry now') return fake.set(id, { state: 'reconnecting' });
  const f = failure('sign-in', NAME, {});
  fake.set(id, { state: 'failed', failure: { kind: 'sign-in', message: f.message, next: f.next, retry: false } });
}

/** A fresh host set as `set` says, the page holding the stream’s host events when `held`, Settings open at Hosts. @param {Page} page @param {(id: string) => void} set @param {boolean} [held] */
async function start(page, set, held = false) {
  await countWrites(page);
  await holdStreamEvents(page);
  const id = freshHost(app, fake, NAME);
  set(id);
  const settings = await openHosts(page, app);
  if (held) await holdEvent(page, 'host');
  return { id, settings, retry: page.locator(`#ho-${id}-retry`) };
}

/** Opens the confirm and gives it with its action. @param {Page} page @param {(typeof CONFIRMS)[number]} c */
async function openConfirm(page, c) {
  const opener = c.kind === 'remove' ? page.getByRole('button', { name: c.opener, exact: true }) : card(page, NAME).getByRole('button', { name: c.opener });
  await opener.click();
  const confirm = page.getByRole('alertdialog', { name: c.title });
  await expect(confirm).toBeVisible();
  return { confirm, go: confirm.locator(c.id) };
}

/** Presses a control with Enter, the first DELETE’s answer held as `o` says. @param {Page} page @param {any} control @param {object} [o] */
async function pressRemove(page, control, o = {}) {
  let n = 0;
  const step = await holdAnswers(page, '**/api/hosts/*', (r) => r.method() === 'DELETE' && n++ === 0, o);
  await control.focus();
  await page.keyboard.press('Enter');
  await step.fetched;
  return step;
}

/** Presses a control that should be held, with a key and the mouse. @param {Page} page @param {any} control */
async function pressAgain(page, control) {
  await control.focus();
  await page.keyboard.press('Enter');
  // Playwright waits for an aria-disabled button to turn on unless forced.
  await control.click({ force: true });
}

/** What the page says once a step is done, in a toast or read aloud. @param {Page} page @param {string} text */
const said = (page, text) =>
  page
    .getByRole('status')
    .filter({ hasText: text })
    .or(page.locator('#live').filter({ hasText: text }))
    .first();
const failed = (/** @type {Page} */ page) => page.getByRole('alert').filter({ hasText: 'Couldn’t' });
const focusInSettings = (/** @type {any} */ settings) => settings.evaluate((/** @type {Element} */ el) => el.contains(document.activeElement));

for (const c of CONFIRMS) {
  test(`#2843 case 3: the ${c.kind} confirm left open while another page removes the host: it closes once that’s heard, and sends nothing`, async ({
    page,
  }) => {
    const { id, settings } = await start(page, (id) => arrange(id, c.kind));
    const { confirm, go } = await openConfirm(page, c);
    app.store.emit('host', { id, removed: true });
    await synced(page, app);
    await expect(card(page, NAME), 'its card goes').toHaveCount(0);
    await expect(confirm, 'its confirm closes with it').toBeHidden();
    expect.soft(await focusInSettings(settings), 'focus stays in Settings').toBe(true);
    if (await go.isVisible()) await go.click();
    expect(await writesSent(page, STEPS), 'nothing sent for a host that’s gone').toBe(0);
    await expect(failed(page), 'nothing failed').toHaveCount(0);
  });
}

test('#2843 case 3, events late: Remove pressed before the page hears another page removed the host: its refusal shows, and the confirm closes once that’s heard', async ({
  page,
}) => {
  allowPageError(page, /status of 404/);
  const { id } = await start(page, (id) => arrange(id, 'remove'), true);
  const { confirm, go } = await openConfirm(page, REMOVE);
  app.store.emit('host', { id, removed: true });
  await go.click();
  await expect(confirm.getByRole('alert'), 'the answer, in the confirm').not.toBeEmpty();
  await releaseEvent(page, 'host');
  await expect(card(page, NAME)).toHaveCount(0);
  await expect(confirm, 'the confirm closes once the host’s removal is heard').toBeHidden();
  expect(await writesSent(page, REMOVES), 'the one press').toBe(1);
});

test('#2843 case 3, two pages: both remove the host, the second’s 404 answered after it hears the first’s: its confirm closes, and Try again isn’t left on', async ({
  page,
  context,
}) => {
  const { id } = await start(page, (id) => arrange(id, 'remove'));
  const other = await context.newPage();
  await countWrites(other);
  await holdStreamEvents(other);
  await openHosts(other, app);
  const a = await openConfirm(page, REMOVE);
  const b = await openConfirm(other, REMOVE);
  // The second page’s press leaves before it hears the first’s removal, and its answer comes after it does.
  await holdEvent(other, 'host');
  let n = 0;
  const stepB = await holdAnswers(other, '**/api/hosts/*', (r) => r.method() === 'DELETE' && n++ === 0);
  await a.go.click();
  await expect(said(page, `Removed ${NAME}`)).toBeVisible();
  expect(app.store.state.hosts[id]).toBeUndefined();
  await b.go.click();
  await stepB.fetched;
  await releaseEvent(other, 'host');
  await expect(card(other, NAME), 'its card goes').toHaveCount(0);
  stepB.release();
  await expect(b.confirm, 'it closes: its host is gone').toBeHidden({ timeout: 3000 });
  expect(await writesSent(other, REMOVES), 'one press on each page').toBe(1);
  await other.close();
});

test('#2843 case 3: Install refused after the page hears another page removed the host: its confirm closes, and Install again isn’t left on', async ({
  page,
}) => {
  allowPageError(page, /status of/);
  const { id } = await start(page, (id) => arrange(id, 'install'));
  fake.installError = failure('unreachable', NAME);
  const { confirm, go } = await openConfirm(page, CONFIRMS[1]);
  const step = await holdAnswers(page, '**/api/hosts/*/install', (r) => r.method() === 'POST');
  await go.click();
  await step.fetched;
  app.store.emit('host', { id, removed: true });
  await synced(page, app);
  await expect(card(page, NAME)).toHaveCount(0);
  await expect(confirm, 'its own step on its way keeps it open').toBeVisible();
  step.release();
  await expect(confirm, 'it closes: its host is gone').toBeHidden({ timeout: 3000 });
  await expect(failed(page), 'nothing failed for a host that’s gone').toHaveCount(0);
});

for (const c of CONFIRMS) {
  test(`#2843 case 3: the ${c.kind} confirm’s step on its way, the page hears another page removed the host, then the answer is lost: the confirm closes`, async ({
    page,
  }) => {
    allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
    const { id } = await start(page, (id) => arrange(id, c.kind));
    const { confirm, go } = await openConfirm(page, c);
    let n = 0;
    const step = await holdAnswers(page, '**/api/hosts/**', (r) => r.method() !== 'GET' && n++ === 0, { fail: true });
    await go.click();
    await step.fetched;
    app.store.emit('host', { id, removed: true });
    await synced(page, app);
    await expect(card(page, NAME)).toHaveCount(0);
    await expect(confirm, 'its own step on its way keeps it open').toBeVisible();
    step.release();
    await expect(confirm, 'it closes: its host is gone').toBeHidden({ timeout: 3000 });
    expect(await writesSent(page, STEPS), 'the one press').toBe(1);
    await expect(failed(page), 'nothing failed for a host that’s gone').toHaveCount(0);
  });
}

test('#2843 case 3, lost: Remove lost before the server had it: it says so, and Try again removes the host', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
  const { id } = await start(page, (id) => arrange(id, 'remove'));
  const { confirm, go } = await openConfirm(page, REMOVE);
  const step = await pressRemove(page, go, { fail: true });
  step.release();
  await expect(go, 'on again').toHaveText('Try again');
  await expect(go).not.toHaveAttribute('aria-disabled', 'true');
  expect(app.store.state.hosts[id], 'the host stays').toBeTruthy();
  await go.click();
  await expect(said(page, `Removed ${NAME}`)).toBeVisible();
  await expect(confirm).toBeHidden();
  await expect(card(page, NAME)).toHaveCount(0);
  expect(await writesSent(page, REMOVES), 'the lost one and Try again').toBe(2);
});

for (const label of /** @type {const} */ (['Retry now', 'Reconnect'])) {
  test(`#2843 Remove answered, the host’s removal not heard yet: ${label} on the old card stays held, sends nothing, and goes with the card`, async ({
    page,
  }) => {
    const { id, retry } = await start(page, (id) => offerRetry(id, label), true);
    await expect(retry).toHaveText(label);
    const { confirm, go } = await openConfirm(page, REMOVE);
    const step = await pressRemove(page, go);
    step.release();
    await expect(said(page, `Removed ${NAME}`)).toBeVisible();
    await expect(confirm).toBeHidden();
    expect(app.store.state.hosts[id], 'the server has removed it').toBeUndefined();
    await expect(card(page, NAME), 'its card stays until the removal is heard').toBeVisible();
    await expect.soft(retry, 'held').toHaveAttribute('aria-disabled', 'true');
    await pressAgain(page, retry);
    expect(await writesSent(page, RETRIES), 'no retry for a host that’s gone').toBe(0);
    await releaseEvent(page, 'host');
    await expect(card(page, NAME)).toHaveCount(0);
    await expect(failed(page), 'nothing failed').toHaveCount(0);
  });
}

test('#2843 Remove lost, Retry now on the card: it turns on again, and its press retries', async ({ page }) => {
  allowPageError(page, /ERR_CONNECTION_RESET|Failed to fetch|net::/);
  const { retry } = await start(page, (id) => offerRetry(id, 'Retry now'));
  const { go } = await openConfirm(page, REMOVE);
  const step = await pressRemove(page, go, { fail: true });
  step.release();
  await expect(go).toHaveText('Try again');
  await page.keyboard.press('Escape');
  await expect(retry, 'on again').not.toHaveAttribute('aria-disabled', 'true');
  await retry.click();
  await expect(said(page, `Connecting to ${NAME}`)).toBeVisible();
  expect(await writesSent(page, RETRIES)).toBe(1);
});

test('#2843 change and back: a host removed, added again under the same name and removed again: one removal each, and nothing fails', async ({ page }) => {
  const { id } = await start(page, (id) => arrange(id, 'remove'));
  await (await openConfirm(page, REMOVE)).go.click();
  await expect(said(page, `Removed ${NAME}`)).toBeVisible();
  await expect(card(page, NAME)).toHaveCount(0);
  const again = app.rt.addHost({ name: NAME }).id;
  arrange(again, 'remove');
  await synced(page, app);
  await page.getByRole('option', { name: NAME }).click();
  await expect(card(page, NAME)).toBeVisible();
  const { confirm, go } = await openConfirm(page, REMOVE);
  await expect(go, 'on').not.toHaveAttribute('aria-disabled', 'true');
  await go.click();
  await expect(confirm).toBeHidden();
  await expect(card(page, NAME)).toHaveCount(0);
  expect(app.store.state.hosts[id]).toBeUndefined();
  expect(app.store.state.hosts[again]).toBeUndefined();
  expect(await writesSent(page, REMOVES), 'one removal each').toBe(2);
  await expect(failed(page), 'nothing failed').toHaveCount(0);
});

test('#2843 an ordinary Remove: one press, the confirm closes, it says so, and the card goes', async ({ page }) => {
  const { id } = await start(page, (id) => arrange(id, 'remove'));
  const { confirm, go } = await openConfirm(page, REMOVE);
  await go.click();
  await expect(confirm).toBeHidden();
  await expect(said(page, `Removed ${NAME}`)).toBeVisible();
  await expect(card(page, NAME)).toHaveCount(0);
  expect(app.store.state.hosts[id]).toBeUndefined();
  expect(await writesSent(page, REMOVES)).toBe(1);
  await expect(failed(page)).toHaveCount(0);
});
