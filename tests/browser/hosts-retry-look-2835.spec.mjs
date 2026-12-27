// Retry now and Reconnect look held exactly while a press of them sends nothing (#2835, gpt’s review of #2842): dimmed
// with aria-disabled while the host’s step or press-once holds them, and on, at full opacity, exactly when a press
// sends. Two windows: a retry answered before the stream brings its change, and the host’s Remove or Install started
// while Retry now is already on its card, with no redraw meanwhile.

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
  ({ app, fake } = await startHosts('hosts-retry-look-2835'));
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').Locator} Locator */

const NAME = 'build.example.com';
const REFUSAL = { status: 409, json: { error: 'Refused for this test.' } };
const RETRIES = /^POST \/api\/hosts\/[^/]+\/retry$/;
const LABELS = /** @type {const} */ (['Retry now', 'Reconnect']);

/** The host’s steps started from a confirm while Retry now is on its card: its opener, its action, what it says meanwhile. */
const STEPS = /** @type {const} */ ([
  { kind: 'remove', url: '**/api/hosts/*', method: 'DELETE', id: '#ho-remove-go', waiting: `Removing Postbox from ${NAME}…`, refused: 'Couldn’t remove' },
  { kind: 'install', url: '**/api/hosts/*/install', method: 'POST', id: '#ho-install-go', waiting: 'Installing…', refused: 'Couldn’t install' },
]);

/** Sets the host where its card offers Retry now, or Reconnect for a sign-in it needs. @param {string} id @param {'Retry now' | 'Reconnect'} label */
function offerRetry(id, label) {
  if (label === 'Retry now') return fake.set(id, { state: 'reconnecting' });
  const f = failure('sign-in', NAME, {});
  fake.set(id, { state: 'failed', failure: { kind: 'sign-in', message: f.message, next: f.next, retry: false } });
}

/** A fresh host offering `label`, Settings open at Hosts, its events held so its card isn’t drawn again. @param {Page} page @param {'Retry now' | 'Reconnect'} label */
async function start(page, label) {
  await holdStreamEvents(page);
  await countWrites(page);
  const id = freshHost(app, fake, NAME);
  fake.set(id, { state: 'reconnecting' });
  await openHosts(page, app);
  offerRetry(id, label);
  return { id, retry: page.locator(`#ho-${id}-retry`) };
}

/** Stops the host’s card being drawn again, and marks its Retry now, so a spec can say it’s the one drawn before. @param {Page} page @param {Locator} retry */
async function keepCard(page, retry) {
  await holdEvent(page, 'host');
  await holdEvent(page, 'host.status');
  await retry.evaluate((el) => Object.assign(window, { drawnBefore: el }));
}

/**
 * Stops the page’s time before a press, so press-once’s 1 s wait for the stream can’t end while the spec looks: only
 * what runFor runs passes. 5 s ahead, so a slow runner never asks the clock to go back, and short of the Hosts tab’s own
 * redraw each 30 s (hosts.mjs). @param {Page} page
 */
const stopTime = async (page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5000);

/** Whether `retry` is still the one keepCard marked. @param {Locator} retry */
const sameRetry = (retry) => retry.evaluate((el) => el === /** @type {any} */ (window).drawnBefore);

/** Looks held: aria-disabled, dimmed as workbench.css dims it. @param {Locator} b @param {string} why */
async function looksHeld(b, why) {
  await expect.soft(b, why).toHaveAttribute('aria-disabled', 'true');
  await expect.soft(b, why).toHaveCSS('opacity', '0.5');
}

/** Looks on: no aria-disabled, at full opacity. @param {Locator} b @param {string} why */
async function looksOn(b, why) {
  await expect(b, why).not.toHaveAttribute('aria-disabled', 'true');
  await expect(b, why).toHaveCSS('opacity', '1');
}

/** Presses with Enter, and says how many retries the page has sent since. @param {Page} page @param {Locator} b */
async function enter(page, b) {
  await b.focus();
  await page.keyboard.press('Enter');
  return writesSent(page, RETRIES);
}

for (const label of LABELS)
  test(`#2835 ${label} answered before the stream brings its change: it looks held while a press sends nothing, then on when one sends`, async ({ page }) => {
    await page.clock.install();
    const { retry } = await start(page, label);
    await expect(retry).toHaveText(label);
    await keepCard(page, retry);
    await stopTime(page);
    let n = 0;
    const step = await holdAnswers(page, '**/api/hosts/*/retry', (r) => r.method() === 'POST' && n++ === 0);
    expect(await enter(page, retry)).toBe(1);
    await step.fetched;
    step.release();
    await expect
      .poll(async () => {
        await page.clock.runFor(40);
        return page.locator('#live').textContent();
      })
      .toBe(`Connecting to ${NAME}`);
    expect(await sameRetry(retry), 'the same Retry now, not drawn again').toBe(true);
    await looksHeld(retry, 'answered, its change not heard yet: held');
    await expect(retry, 'focus stays on it').toBeFocused();
    expect(await enter(page, retry), 'a press sends nothing').toBe(1);
    await page.clock.resume();
    await releaseEvent(page, 'host.status');
    await releaseEvent(page, 'host');
    await synced(page, app);
    await looksOn(retry, 'on once the change is heard');
    await expect(retry).toHaveText(label);
    expect(await enter(page, retry), 'and a press sends').toBe(2);
  });

for (const s of STEPS)
  for (const label of LABELS)
    test(`#2835 ${s.kind} started while ${label} is on the card already: it looks held, saying so, while a press sends nothing, then on when one sends`, async ({
      page,
    }) => {
      allowPageError(page, /status of 409/);
      const { id, retry } = await start(page, label);
      // Install… shows beside Retry now when Postbox’s own install there failed.
      if (s.kind === 'install') fake.set(id, { ...fake.status(id), update: { outcome: 'failed', version: '2', error: 'Install failed' } });
      await synced(page, app);
      await expect(retry).toHaveText(label);
      if (s.kind === 'install') await expect(card(page, NAME).getByRole('button', { name: 'Install…' })).toBeVisible();
      await keepCard(page, retry);
      const opener =
        s.kind === 'remove' ? page.getByRole('button', { name: `Remove ${NAME}`, exact: true }) : card(page, NAME).getByRole('button', { name: 'Install…' });
      await opener.click();
      const go = page.locator(s.id);
      let n = 0;
      const step = await holdAnswers(page, s.url, (r) => r.method() === s.method && n++ === 0, { refuse: REFUSAL });
      await go.click();
      await step.fetched;
      await page.keyboard.press('Escape');
      await expect(go).toBeHidden();
      expect(await sameRetry(retry), 'the Retry now drawn before, not drawn again').toBe(true);
      await looksHeld(retry, `held while the ${s.kind} is on its way`);
      await expect.soft(retry, 'saying what’s on its way').toHaveText(s.waiting);
      expect(await enter(page, retry), 'a press sends nothing').toBe(0);
      step.release();
      await expect(page.getByRole('alert').filter({ hasText: s.refused })).toBeVisible();
      await looksOn(retry, 'on once it’s answered');
      await expect(retry).toHaveText(label);
      await expect(retry, 'focus stays on it').toBeFocused();
      expect(await enter(page, retry), 'and a press sends').toBe(1);
    });

test('#2835 Remove started once Retry now is answered, before its change is heard: it stays held until the removal is answered', async ({ page }) => {
  allowPageError(page, /status of 409/);
  await page.clock.install();
  const { retry } = await start(page, 'Retry now');
  await expect(retry).toHaveText('Retry now');
  await keepCard(page, retry);
  await stopTime(page);
  let retries = 0;
  const answered = await holdAnswers(page, '**/api/hosts/*/retry', (r) => r.method() === 'POST' && retries++ === 0);
  expect(await enter(page, retry)).toBe(1);
  await answered.fetched;
  answered.release();
  await expect
    .poll(async () => {
      await page.clock.runFor(40);
      return page.locator('#live').textContent();
    })
    .toBe(`Connecting to ${NAME}`);
  let removals = 0;
  const removal = await holdAnswers(page, '**/api/hosts/*', (r) => r.method() === 'DELETE' && removals++ === 0, { refuse: REFUSAL });
  await page.getByRole('button', { name: `Remove ${NAME}`, exact: true }).click();
  await page.locator('#ho-remove-go').click();
  await removal.fetched;
  await expect(retry, 'press-once still holds it').toHaveAttribute('aria-busy', 'true');
  await page.clock.resume();
  await expect(retry, 'press-once let it go').not.toHaveAttribute('aria-busy', 'true');
  expect(await sameRetry(retry), 'the same Retry now, not drawn again').toBe(true);
  await looksHeld(retry, 'held while the removal is on its way');
  await expect(retry, 'saying what’s on its way').toHaveText(`Removing Postbox from ${NAME}…`);
  removal.release();
  await looksOn(retry, 'on once it’s answered');
  await expect(retry).toHaveText('Retry now');
});
