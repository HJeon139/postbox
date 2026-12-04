// One press, one request (#2102, app/js/press-once.mjs). A button that writes to the server showed nothing between its
// press and the answer, and took a second press: a second request, and for Send now an error about a send that had
// worked. Each request here is held behind a latch: the button must say it’s busy in the frame after the press, a
// second press must send nothing, and a refused write must leave a button that works.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { held } from './held-route.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { controlAt, posts, pressAndWatch } from './press-twice.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** What an agent’s turn does, by its handle. @type {Map<string, (ctx: any) => Promise<void>>} */
const scripts = new Map();
test.beforeAll(async () => {
  app = await startPostbox('press-once');
  arrange.withAdapter(app.rt, {
    name: 'claude-code',
    folderFor: async () => app.root,
    async deliver(session, message, ctx) {
      if (message.kind === 'lint') return;
      await scripts.get(session.handle)?.(ctx);
    },
  });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

let count = 0;
/** A conversation whose agent’s first turn fails, and whose later turns wait until let go: for Retry, Dismiss, Stop and Send now. */
async function failedThenHeld(page) {
  const n = ++count;
  const persona = app.rt.createPersona({ handle: `presser-${n}`, backend: 'claude-code' });
  const thread = app.rt.createThread({ projectId: Object.keys(app.store.state.projects)[0], title: `Press ${n}`, personaIds: [persona.id] });
  const state = { fail: true, release: () => {}, turns: 0 };
  scripts.set(persona.handle, async (ctx) => {
    state.turns++;
    if (state.fail) throw new Error('The scripted backend failed.');
    await new Promise((go) => {
      state.release = () => go(undefined);
      ctx.signal.addEventListener('abort', () => go(undefined), { once: true });
    });
    ctx.text('Done.');
  });
  app.rt.sendMessage(thread.id, { text: `@${persona.handle} start` });
  await expect.poll(() => arrange.liveTurns(app.rt) + arrange.exitingTurns(app.rt), { message: 'the first turn to fail' }).toBe(0);
  await page.goto(`${app.origin}/#/t/${thread.id}`);
  await synced(page, app);
  return { thread, state, handle: persona.handle };
}

/**
 * Presses a button twice while its request is held, and says what the page showed in the frame after the first press
 * and how many requests went. @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} button @param {string} glob
 */
async function pressedTwice(page, button, glob) {
  const post = await held(page, glob);
  await button.evaluate((b) => {
    b.addEventListener('click', () => requestAnimationFrame(() => /** @type {any} */ ((window.busyNextFrame = b.getAttribute('aria-busy')))), { once: true });
  });
  await button.click();
  await expect.poll(post.seen, { message: 'the request reached the server’s door' }).toBe(1);
  await page.waitForFunction(() => /** @type {any} */ (window).busyNextFrame !== undefined, null, { polling: 'raf' });
  const busy = await page.evaluate(() => /** @type {any} */ (window).busyNextFrame);
  await page.evaluate(() => delete (/** @type {any} */ (window).busyNextFrame));
  // The second press, on a button that says it’s busy: Playwright’s click waits for an enabled one, so it’s forced.
  await button.click({ force: true });
  const seen = post.seen();
  post.letGo();
  await page.unrouteAll({ behavior: 'wait' });
  return { busy, seen };
}

test('#2102 Retry, Dismiss, Stop and Send now each show the press at once and send one request for two presses', async ({ page }) => {
  const { thread, state, handle } = await failedThenHeld(page);
  const callout = page.locator('#main .callout');
  // Dismiss first, on the failed reply: Retry stays after it.
  expect.soft(await pressedTwice(page, callout.getByRole('button', { name: 'Dismiss' }), '**/items/*/dismiss'), 'Dismiss').toEqual({ busy: 'true', seen: 1 });
  await expect(callout.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
  state.fail = false;
  expect.soft(await pressedTwice(page, callout.getByRole('button', { name: 'Retry' }), '**/items/*/retry'), 'Retry').toEqual({ busy: 'true', seen: 1 });
  const stop = page.locator('.composer button.stop');
  await expect(stop, 'the retried turn runs').toBeVisible();
  expect.soft(state.turns, 'one turn for the two presses of Retry').toBe(2);
  // A message for the busy agent waits in its queue: Send now, twice.
  app.rt.sendMessage(thread.id, { text: `@${handle} a queued message` });
  await synced(page, app);
  await page
    .getByRole('button', { name: new RegExp(`queued for ${handle}`) })
    .first()
    .click();
  const sendNow = page.getByRole('dialog').getByRole('button', { name: /Send now/ });
  expect.soft(await pressedTwice(page, sendNow, '**/queue/*/send'), 'Send now').toEqual({ busy: 'true', seen: 1 });
  await expect(page.locator('.toast').filter({ hasText: 'Couldn’t send now' }), 'no error for a send that worked').toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(stop, 'the queued message’s turn runs').toBeVisible();
  expect.soft(await pressedTwice(page, stop, '**/sessions/*/stop'), 'Stop').toEqual({ busy: 'true', seen: 1 });
  state.release();
  await expect(page.locator('.composer button.send'), 'the composer’s button is Send again, and free').not.toHaveAttribute('aria-busy', 'true');
});

for (const by of /** @type {const} */ (['click', 'tap']))
  test(`#2102 Dismiss on a failed reply leaves its place empty for as long as a double ${by} takes: Retry doesn’t slide under it`, async ({ browser }) => {
    // No route is held: Dismiss goes when it’s pressed, and Retry slid to where it was (found by hand in a long room,
    // 2 of 2 in Chromium and WebKit; the same as a host card’s, press-still-host.spec.mjs).
    const context = await browser.newContext({ hasTouch: by === 'tap' });
    const page = await context.newPage();
    const { state } = await failedThenHeld(page);
    const callout = page.locator('#main .callout');
    const retries = posts(page, /\/items\/[^/]+\/retry$/);
    const dismisses = posts(page, /\/items\/[^/]+\/dismiss$/);
    const pressed = await pressAndWatch(page, callout.getByRole('button', { name: 'Dismiss' }), by);
    await expect(callout.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    const seen = await pressed.seen();
    expect(
      seen.filter((name) => name && name !== 'Dismiss'),
      'what a second press within the second would have landed on, other than Dismiss',
    ).toEqual([]);
    await synced(page, app);
    expect(dismisses(), 'dismissed once').toBe(1);
    expect(retries(), 'nothing retried').toBe(0);
    expect(state.turns, 'and no second turn ran').toBe(1);
    // The second has gone by: Retry is at the callout’s edge, where a press on it is meant.
    await expect.poll(() => controlAt(page, pressed.at), { message: 'Retry, once the hold is over' }).toBe('Retry');
    await context.close();
  });

test('#2102 two real taps on a failed reply’s Dismiss dismiss it and retry nothing', async ({ browser }) => {
  // By touch the finger leaves the page at each lift, before its click: the second tap’s leave must not end the hold
  // it is meant to meet (#2103’s fourth review). The second tap goes once Dismiss is gone, with the server fast.
  const context = await browser.newContext({ hasTouch: true });
  const page = await context.newPage();
  const { state } = await failedThenHeld(page);
  const callout = page.locator('#main .callout');
  const retries = posts(page, /\/items\/[^/]+\/retry$/);
  const dismisses = posts(page, /\/items\/[^/]+\/dismiss$/);
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await callout.getByRole('button', { name: 'Dismiss' }).boundingBox());
  const at = /** @type {[number, number]} */ ([box.x + box.width / 2, box.y + box.height / 2]);
  await page.touchscreen.tap(...at);
  await expect(callout.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
  await page.touchscreen.tap(...at);
  await synced(page, app);
  expect(dismisses(), 'dismissed once').toBe(1);
  expect(retries(), 'nothing retried').toBe(0);
  expect(state.turns, 'and no second turn ran').toBe(1);
  await context.close();
});

test('#2102 a button whose write the server refuses is free again at once, beside what went wrong', async ({ page }) => {
  await failedThenHeld(page);
  allowPageError(page, /500|Failed to load resource/);
  const post = await held(page, '**/items/*/dismiss', { status: 500, body: { error: 'Something went wrong on the server. Try again.' } });
  const dismiss = page.locator('#main .callout').getByRole('button', { name: 'Dismiss' });
  await dismiss.click();
  await expect(dismiss).toHaveAttribute('aria-busy', 'true');
  post.letGo();
  await expect(page.locator('.toast').filter({ hasText: 'It wasn’t dismissed' })).toBeVisible();
  await expect(dismiss, 'free to press again').not.toHaveAttribute('aria-busy', 'true');
  await expect(dismiss).not.toHaveAttribute('aria-disabled', 'true');
});

test('#2102 a click that only asks the server for a list holds no control: an agent’s sheet opens, and its button stays free', async ({ page }) => {
  const { handle } = await failedThenHeld(page);
  // The sheet asks the backend’s harness for its models as it opens, with a POST that reads (model-field.mjs).
  const models = await held(page, '**/api/backends/*/models', { status: 200, body: { models: [] } });
  const name = page.locator('.rail .agent-row').filter({ hasText: handle }).locator('.agent-btn');
  await name.click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await expect.poll(models.seen, { message: 'the sheet asked for the models' }).toBeGreaterThan(0);
  await expect(name, 'the button that opened it isn’t held by that').not.toHaveAttribute('aria-busy', 'true');
  models.letGo();
});

test('#2102 a write answered with no change on the stream frees its button, and one never answered frees it at the bound', async ({ page }) => {
  await page.clock.install();
  await failedThenHeld(page);
  const dismiss = page.locator('#main .callout').getByRole('button', { name: 'Dismiss' });
  // Answered by the test, so the server makes no change and the stream brings none.
  const post = await held(page, '**/items/*/dismiss', { status: 200, body: {} });
  await dismiss.click();
  await expect(dismiss).toHaveAttribute('aria-busy', 'true');
  post.letGo();
  await expect(dismiss, 'free again without a change to wait for').not.toHaveAttribute('aria-busy', 'true');
  await page.unrouteAll({ behavior: 'wait' });
  // And a write that is never answered: held until the bound, then free, as the button was before the hold existed.
  await page.route('**/items/*/dismiss', () => new Promise(() => {}));
  await dismiss.click();
  await expect(dismiss).toHaveAttribute('aria-busy', 'true');
  await page.clock.fastForward(9000);
  await expect(dismiss, 'still held short of the bound').toHaveAttribute('aria-busy', 'true');
  await page.clock.fastForward(1500);
  await expect(dismiss, 'free at the bound').not.toHaveAttribute('aria-busy', 'true');
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('#2102 a held control that says aria-disabled="false" dims while it’s held, and says false again after', async ({ page }) => {
  await failedThenHeld(page);
  const post = await held(page, '**/api/probe', { status: 200, body: {} });
  // A control as manage-list.mjs draws its bar actions: aria-disabled always there, "false" while it can be pressed.
  await page.evaluate(async () => {
    const { api } = await import('/app/js/client.mjs');
    const b = Object.assign(document.createElement('button'), { type: 'button', id: 'probe', textContent: 'Probe' });
    b.setAttribute('aria-disabled', 'false');
    b.onclick = () => void api('/api/probe', {}).catch(() => {});
    Object.assign(b.style, { position: 'fixed', top: '80px', left: '80px', zIndex: '99' });
    document.body.append(b);
  });
  const probe = page.locator('#probe');
  await probe.click();
  await expect(probe, 'dimmed while held').toHaveAttribute('aria-disabled', 'true');
  post.letGo();
  await expect(probe, 'as it was, once answered').toHaveAttribute('aria-disabled', 'false');
});
