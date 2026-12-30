// One step per host, whichever control starts it (#2835, case 2): Retry now and Reconnect start a step on the host as
// Install, Remove and Take over do, so they take the same per-host hold (#2808). While any of them is on its way the
// others wait and send nothing, and they turn on again once it’s answered: done, refused or lost. Also what can happen
// in the same window: a retry that never answers, Settings closed and opened again, and the host removed elsewhere.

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
  ({ app, fake } = await startHosts('hosts-retry-step-2835'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page */

const NAME = 'build.example.com';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };

/** The host’s confirms: how its host starts, the button that opens it, its title, its action, and its step. */
const CONFIRMS = /** @type {const} */ ([
  {
    kind: 'install',
    opener: 'Install…',
    title: `Install Postbox on ${NAME}?`,
    action: 'Install',
    id: '#ho-install-go',
    step: /^POST \/api\/hosts\/[^/]+\/install$/,
    url: '**/api/hosts/*/install',
    method: 'POST',
    waiting: 'Installing…',
    done: `Installed Postbox on ${NAME}`,
  },
  {
    kind: 'remove',
    opener: `Remove ${NAME}`,
    title: `Remove ${NAME}?`,
    action: `Remove Postbox from ${NAME}`,
    id: '#ho-remove-go',
    step: /^DELETE \/api\/hosts\/[^/]+$/,
    url: '**/api/hosts/*',
    method: 'DELETE',
    waiting: `Removing Postbox from ${NAME}…`,
    done: `Removed ${NAME}`,
  },
  {
    kind: 'takeover',
    opener: 'Take over…',
    title: `Take over ${NAME}?`,
    action: 'Take over',
    id: '#ho-takeover-go',
    step: /^POST \/api\/hosts\/[^/]+\/retry$/,
    url: '**/api/hosts/*/retry',
    method: 'POST',
    waiting: 'Taking over…',
    done: `Taking over ${NAME}`,
  },
]);
/** @typedef {(typeof CONFIRMS)[number]} Confirm */
const [INSTALL, REMOVE, TAKEOVER] = CONFIRMS;
const RETRIES = /^POST \/api\/hosts\/[^/]+\/retry$/;

/** Sets the host as each confirm needs it: not installed for Install, busy for Take over, connected for Remove. @param {string} id @param {Confirm} c */
function arrange(id, c) {
  if (c.kind === 'install') return fake.set(id, { state: 'not-installed' });
  if (c.kind === 'remove') return fake.set(id, { state: 'connected', lastHeard: Date.now() });
  const busy = failure('busy', NAME, { why: 'Another Postbox is attached.' });
  fake.set(id, { state: 'failed', failure: { kind: 'busy', message: busy.message, next: busy.next, retry: false } });
}

/** Sets the host where its card offers Retry now, or Reconnect for a sign-in it needs. @param {string} id @param {'Retry now' | 'Reconnect'} label */
function offerRetry(id, label) {
  if (label === 'Retry now') return fake.set(id, { state: 'reconnecting' });
  const f = failure('sign-in', NAME, {});
  fake.set(id, { state: 'failed', failure: { kind: 'sign-in', message: f.message, next: f.next, retry: false } });
}

/** The host’s retries the server took, not its takeovers. @param {string} id */
const retried = (id) => fake.calls.filter(([k, h, o]) => k === 'connect' && h === id && !o?.takeover).length;

/** Opens the confirm and gives it with its action. @param {Page} page @param {Confirm} c */
async function openConfirm(page, c) {
  const opener = c.kind === 'remove' ? page.getByRole('button', { name: c.opener, exact: true }) : card(page, NAME).getByRole('button', { name: c.opener });
  await opener.click();
  const confirm = page.getByRole('alertdialog', { name: c.title });
  await expect(confirm).toBeVisible();
  return { confirm, go: confirm.locator(c.id) };
}

/** A fresh host, Settings open at Hosts. @param {Page} page */
async function start(page) {
  await countWrites(page);
  const id = freshHost(app, fake, NAME);
  fake.set(id, { state: 'reconnecting' });
  const settings = await openHosts(page, app);
  return { id, settings, retry: page.locator(`#ho-${id}-retry`) };
}

/** Presses a control with Enter, the first of its requests held as `o` says. @param {Page} page @param {any} control @param {string} url @param {(r: any) => boolean} which @param {object} [o] */
async function press(page, control, url, which, o = {}) {
  let n = 0;
  const step = await holdAnswers(page, url, (r) => which(r) && n++ === 0, o);
  await control.focus();
  await page.keyboard.press('Enter');
  await step.fetched;
  return step;
}

/** A retry’s request, not a takeover’s. @param {any} r */
const isRetry = (r) => r.method() === 'POST' && r.postDataJSON()?.takeover === false;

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

for (const [c, label] of /** @type {const} */ ([
  [INSTALL, 'Retry now'],
  [REMOVE, 'Reconnect'],
  [TAKEOVER, 'Retry now'],
]))
  test(`#2835 ${c.kind} on its way: the host’s ${label} waits for it and sends nothing, then retries once it’s ${c.kind === 'remove' ? 'refused' : 'done'}`, async ({
    page,
  }) => {
    if (c.kind === 'remove') allowPageError(page, /status of 409/);
    await holdStreamEvents(page);
    const { id, retry } = await start(page);
    arrange(id, c);
    // Reconnecting, the card offers Retry now already: gone, the page has heard what was arranged, so the one below is new.
    await expect(retry).toBeHidden();
    await holdEvent(page, 'host');
    const first = await openConfirm(page, c);
    // A removal refused, so the host and its card stay.
    const step = await press(page, first.go, c.url, (r) => r.method() === c.method, c.kind === 'remove' ? { refuse: REFUSAL } : {});
    await page.keyboard.press('Escape');
    await expect(first.confirm).toBeHidden();
    offerRetry(id, label);
    await expect(retry).toBeVisible();
    await expect.soft(retry, 'held as it’s drawn').toHaveAttribute('aria-disabled', 'true');
    await expect.soft(retry, 'saying what’s on its way').toHaveText(c.waiting);
    await pressAgain(page, retry);
    expect(await writesSent(page, RETRIES), 'no retry while the step is on its way').toBe(c.kind === 'takeover' ? 1 : 0);
    step.release();
    if (c.kind === 'remove') await expect(page.getByRole('alert').filter({ hasText: `Couldn’t remove ${NAME}` })).toBeVisible();
    else await expect(said(page, c.done)).toBeVisible();
    await expect(retry, 'on again once it’s answered').not.toHaveAttribute('aria-disabled', 'true');
    await expect(retry).toHaveText(label);
    await retry.click();
    await expect(said(page, `Connecting to ${NAME}`)).toBeVisible();
    expect(retried(id), 'one retry').toBe(1);
    await releaseEvent(page, 'host');
  });

for (const c of [REMOVE, INSTALL, TAKEOVER])
  test(`#2835 Retry now on its way: the host’s ${c.kind} confirm waits for it in its own words and sends nothing, then works once it’s answered`, async ({
    page,
  }) => {
    const { id, retry } = await start(page);
    const step = await press(page, retry, '**/api/hosts/*/retry', isRetry);
    await expect.soft(retry, 'Retry now itself held').toHaveAttribute('aria-disabled', 'true');
    arrange(id, c);
    const { go } = await openConfirm(page, c);
    await expect.soft(go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
    await expect.soft(go, 'in its own words').toHaveText(c.action);
    await pressAgain(page, go);
    expect(await writesSent(page, c.step), `no ${c.kind} while the retry is on its way`).toBe(c.kind === 'takeover' ? 1 : 0);
    step.release();
    await expect(go, 'on again once the retry is answered').not.toHaveAttribute('aria-disabled', 'true');
    await go.click();
    await expect(said(page, c.done)).toBeVisible();
    expect(await writesSent(page, c.step), `one ${c.kind}`).toBe(c.kind === 'takeover' ? 2 : 1);
  });

test('#2835 Retry now: a retry that never answers stays held past press-once’s 10 s, and the host’s Remove confirm waits for it', async ({ page }) => {
  await page.clock.install();
  const { retry } = await start(page);
  await press(page, retry, '**/api/hosts/*/retry', isRetry);
  // press-once.mjs frees a pressed control after HOLD_MS (10 s); the host’s step holds until it’s answered.
  await page.clock.fastForward(11_000);
  await expect.soft(retry, 'still held').toHaveAttribute('aria-disabled', 'true');
  await pressAgain(page, retry);
  expect(await writesSent(page, RETRIES), 'one retry').toBe(1);
  const { go } = await openConfirm(page, REMOVE);
  await expect.soft(go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
  await pressAgain(page, go);
  expect(await writesSent(page, REMOVE.step), 'no removal').toBe(0);
});

test('#2835 Retry now: Settings closed and opened again while the retry is on its way: Retry now and the Remove confirm wait, then turn on', async ({
  page,
}) => {
  const { id, settings, retry } = await start(page);
  const step = await press(page, retry, '**/api/hosts/*/retry', isRetry);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await page.evaluate(() => import('/app/js/sheets.mjs').then((m) => m.openSettings('hosts')));
  await expect.soft(retry, 'drawn held').toHaveAttribute('aria-disabled', 'true');
  await pressAgain(page, retry);
  expect(await writesSent(page, RETRIES), 'one retry').toBe(1);
  const { go } = await openConfirm(page, REMOVE);
  await expect.soft(go, 'held as it opens').toHaveAttribute('aria-disabled', 'true');
  await pressAgain(page, go);
  expect(await writesSent(page, REMOVE.step), 'no removal while the retry is on its way').toBe(0);
  step.release();
  await expect(go, 'on again once the retry is answered').not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
  expect(retried(id), 'the server retried once').toBe(1);
});

for (const how of /** @type {const} */ (['refused', 'lost']))
  test(`#2835 Retry now ${how}: it says so and turns on again, and the host’s Remove confirm isn’t held`, async ({ page }) => {
    allowPageError(page, how === 'refused' ? /status of 409/ : /ERR_CONNECTION_RESET|Failed to fetch|net::/);
    const { id, retry } = await start(page);
    const step = await press(page, retry, '**/api/hosts/*/retry', isRetry, how === 'refused' ? { refuse: REFUSAL } : { fail: true });
    step.release();
    await expect(page.getByRole('alert').filter({ hasText: `Couldn’t connect to ${NAME}` })).toBeVisible();
    await expect(retry).not.toHaveAttribute('aria-disabled', 'true');
    await expect(retry).toHaveText('Retry now');
    const { go } = await openConfirm(page, REMOVE);
    await expect(go, 'not held').not.toHaveAttribute('aria-disabled', 'true');
    await go.click();
    await expect(said(page, REMOVE.done)).toBeVisible();
    expect(app.store.state.hosts[id], 'removed').toBeUndefined();
  });

test('#2835 Retry now: the host removed by another page while the retry is on its way: its card goes, and nothing fails', async ({ page }) => {
  const { id, retry } = await start(page);
  const step = await press(page, retry, '**/api/hosts/*/retry', isRetry);
  app.store.emit('host', { id, removed: true });
  await synced(page, app);
  await expect(card(page, NAME)).toHaveCount(0);
  step.release();
  await expect(said(page, `Connecting to ${NAME}`)).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'Couldn’t' }), 'nothing failed').toHaveCount(0);
});
