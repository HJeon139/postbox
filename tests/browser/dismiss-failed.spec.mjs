// #883: a failed reply’s callout offers Dismiss beside Retry. Dismiss keeps the error readable, quiets the callout to
// a “Dismissed” row with Retry (no role=alert, so a screen reader isn’t told again on every redraw), and the agent
// stops asking for the person. Retry after Dismiss still shows “Retried below”. At 375 and 1280 px; the lagged run sets
// POSTBOX_STREAM_LAG.

import { expect, test } from '@playwright/test';
import { withNetwork, withTransient } from '../../server/harness-failure.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { heldBackend } from './side-threads.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {ReturnType<typeof heldBackend>} */
let held;
test.beforeAll(async () => {
  app = await startPostbox('dismiss-failed');
  held = heldBackend(app);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const ERROR = 'API Error: Request rejected (429). Too many tokens, please wait before trying again.';

/** A room whose agent's turn really failed, so its reply is the need and Retry can run it again. */
async function failedRoom(title, error = () => new Error(ERROR)) {
  const { rt, store } = app;
  const researcher = Object.values(store.state.personas).find((p) => p.handle === 'researcher');
  const t = rt.createThread({ projectId: Object.values(rt.store.state.projects)[0].id, title, personaIds: [researcher.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  held.scripts.set(se.id, async () => {
    throw error();
  });
  rt.sendMessage(t.id, { text: '@researcher which dates are riskiest?' });
  await expect.poll(() => store.state.sessions[se.id].state, { message: 'the failed turn' }).toBe('failed');
  const it = store.items(t.id).find((x) => x.kind === 'agent' && x.status === 'failed' && x.sessionId === se.id);
  return { t, se, it };
}

for (const width of [375, 1280])
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`#883 Dismiss quiets a failed reply, keeps its error and Retry, and the agent stops asking (${width} px)`, async ({ page }) => {
      const { t, se, it } = await failedRoom(`Dismiss ${width}`);
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      const reply = page.locator(`#main [data-key="${it.id}"]`);
      const callout = reply.locator('.callout');
      await expect(callout).toHaveAttribute('role', 'alert');
      await expect(callout.getByRole('button')).toHaveText(['Retry', 'Dismiss']);
      await callout.getByRole('button', { name: 'Dismiss' }).click();
      await expect.poll(() => app.store.state.sessions[se.id].needs, { message: 'the need is released' }).toBe(null);
      await expect(reply.locator('.callout')).not.toHaveAttribute('role', 'alert');
      await expect(reply).toContainText('Dismissed');
      await expect(reply).toContainText('Too many tokens');
      await expect(reply.locator('.callout').getByRole('button')).toHaveText(['Retry']);
      // A reload draws the same quiet row.
      await page.reload();
      await synced(page, app);
      await expect(reply.locator('.callout')).not.toHaveAttribute('role', 'alert');
      await expect(reply.locator('.callout').getByRole('button')).toHaveText(['Retry']);
      expect(await page.locator('#main [role="alert"]').count(), 'no alert left in the room').toBe(0);
    });

    test(`#883 Enter on Dismiss leaves focus on the reply’s Retry, not the page (${width} px)`, async ({ page }) => {
      const { t, it } = await failedRoom(`Dismiss by keyboard ${width}`);
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      const reply = page.locator(`#main [data-key="${it.id}"]`);
      await reply.locator('.callout').getByRole('button', { name: 'Dismiss' }).focus();
      await page.keyboard.press('Enter');
      await expect(reply).toContainText('Dismissed');
      await expect(reply.locator('.callout').getByRole('button', { name: 'Retry' })).toBeFocused();
      // The keyboard has no pointer to slide a button under: Dismiss leaves no empty place behind (press-still.mjs).
      await expect(reply.locator('.press-still')).toHaveCount(0);
    });

    test(`#883 Retry after Dismiss runs the turn again and shows “Retried below”, not “Dismissed” (${width} px)`, async ({ page }) => {
      const { t, se, it } = await failedRoom(`Retry after dismiss ${width}`);
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      const reply = page.locator(`#main [data-key="${it.id}"]`);
      await reply.locator('.callout').getByRole('button', { name: 'Dismiss' }).click();
      await expect(reply).toContainText('Dismissed');
      const before = held.turns.length;
      await reply.locator('.callout').getByRole('button', { name: 'Retry' }).click();
      await expect.poll(() => app.store.items(t.id).find((x) => x.id === it.id)?.status, { message: 'the reply is retried' }).toBe('retried');
      expect(held.turns.length, 'the turn ran again').toBeGreaterThan(before);
      await expect(reply).toContainText('Retried below');
      await expect(reply).not.toContainText('Dismissed');
      held.release(se.id);
    });
  });

for (const width of [375, 1280])
  test.describe(`${width} px, a provider’s passing failure`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`#1713 a reply its provider overloaded says when it tries again, with no alert, and nobody is asked (${width} px)`, async ({ page }) => {
      // The wait is held, so the reply stays as it is while it waits (config.retryAfter, as in turn-transient.test.mjs).
      app.rt.config.retryAfter = () => {};
      try {
        const overloaded = () => withTransient(new Error('API Error: 529 Overloaded'), 529);
        const { t, se, it } = await failedRoom(`Overloaded ${width}`, overloaded);
        await page.goto(`${app.origin}/#/t/${t.id}`);
        await synced(page, app);
        const reply = page.locator(`#main [data-key="${it.id}"]`);
        await expect(reply).toContainText('Postbox will try again in 30 s');
        await expect(reply.locator('.callout')).not.toHaveAttribute('role', 'alert');
        await expect(reply.locator('.callout').getByRole('button')).toHaveText(['Retry', 'Dismiss']);
        expect(await page.locator('#main [role="alert"]').count(), 'no alert in the room').toBe(0);
        expect(app.store.state.sessions[se.id].needs ?? null, 'it doesn’t need the person').toBe(null);
      } finally {
        delete app.rt.config.retryAfter;
      }
    });
  });

for (const width of [375, 1280])
  test.describe(`${width} px, a scheduled wake the network took`, () => {
    test.use({ viewport: { width, height: 900 }, locale: 'en-US' });

    test(`#466 a wake’s reply the network took raises no alert, nobody is asked, and its row says when it retries (${width} px)`, async ({ page }) => {
      const { rt, store } = app;
      const researcher = Object.values(store.state.personas).find((p) => p.handle === 'researcher');
      const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title: `Wake lost ${width}`, personaIds: [researcher.id] });
      const [se] = arrange.sessionsIn(rt, t.id);
      const sc = arrange.schedule(rt, se.id, { inMs: 60_000, note: 'Check the run.' });
      held.scripts.set(se.id, async () => {
        throw withNetwork(new Error('API Error: Connection error.'), true);
      });
      arrange.fireWake(rt, sc.id);
      await expect.poll(() => store.state.sessions[se.id].wakeRetry?.scheduleId, { message: 'the wake waits to retry' }).toBe(sc.id);
      // Its retry is held, so the row stays as it is while it waits.
      arrange.cancelScheduledTimer(rt, sc.id);
      const at = store.state.schedules[sc.id].at;
      expect(store.state.sessions[se.id].wakeRetry.at, 'the row’s time is the schedule’s').toBe(at);
      try {
        await page.goto(`${app.origin}/#/t/${t.id}`);
        await synced(page, app);
        const it = store.items(t.id).find((x) => x.kind === 'agent' && x.status === 'failed' && x.sessionId === se.id);
        const reply = page.locator(`#main [data-key="${it.id}"]`);
        await expect(reply).toContainText('Connection error');
        await expect(reply.locator('.callout')).not.toHaveAttribute('role', 'alert');
        expect(await page.locator('#main [role="alert"]').count(), 'no alert in the room').toBe(0);
        const clock = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
        await expect(page.locator(`#agent-row-${se.id} .agent-state`)).toHaveText(` · retrying at ${clock}`);
        expect(store.state.sessions[se.id].needs ?? null, 'it doesn’t need the person').toBe(null);
      } finally {
        rt.cancelSchedule(sc.id);
      }
    });
  });

// #2188: a failed turn that Claude Code started itself, for its background work, was asked nothing (`asked: { cli: true }`,
// server/turn-marks.mjs). Retry would have nothing to send, so the callout offers Dismiss alone and says why.
test('#2188 a failed turn Claude Code started itself offers Dismiss, not Retry, and says why', async ({ page }) => {
  const { t, se, it } = await failedRoom('CLI turn failed');
  app.rt.threads.patchItem(t.id, it.id, { asked: { cli: true } });
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const callout = page.locator(`#main [data-key="${it.id}"] .callout`);
  await expect(callout.getByRole('button')).toHaveText(['Dismiss']);
  await expect(callout).toContainText('Claude Code started this turn itself, so there’s nothing to send again.');
  await expect(callout, 'quiet: the person didn’t ask for it and can only dismiss it').not.toHaveAttribute('role', 'alert');
  await callout.getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(() => app.store.state.sessions[se.id].needs, { message: 'the need is released' }).toBe(null);
  await expect(callout).toContainText('Dismissed');
  await expect(callout.getByRole('button')).toHaveCount(0);
});
