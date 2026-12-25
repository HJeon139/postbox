// #2646: an agent whose turn failed, and whose own scheduled wake then went well. A failed turn that carried the person’s
// message stays theirs: the agent’s row reads needs you, not failed, and the reply keeps its alert, Retry and Dismiss.
// A failure of the agent’s own wake ends there: the row reads idle, and the reply keeps Retry. At 375 and 1280 px; the
// lagged run sets POSTBOX_STREAM_LAG.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { heldBackend } from './side-threads.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {ReturnType<typeof heldBackend>} */
let held;
test.beforeAll(async () => {
  app = await startPostbox('failed-then-worked');
  held = heldBackend(app);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

const ERROR = 'The agent stopped: something went wrong.';
const fails = async () => {
  throw new Error(ERROR);
};

/** A room with @researcher, and its own scheduled wake fired now, its turn scripted by `script`. */
function roomOf(title) {
  const { rt, store } = app;
  const researcher = Object.values(store.state.personas).find((p) => p.handle === 'researcher');
  const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title, personaIds: [researcher.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const wake = async (/** @type {(ctx: any) => any} */ script) => {
    held.scripts.set(se.id, script);
    const sc = rt.schedule(se.id, { inMs: 60_000, note: 'Check the run.' });
    arrange.fireWake(rt, sc.id);
  };
  const failedReply = () => store.items(t.id).find((x) => x.kind === 'agent' && x.status === 'failed' && x.sessionId === se.id);
  return { t, se, wake, failedReply, state: () => store.state.sessions[se.id].state };
}

const words = (page, se) => page.locator(`#agent-row-${se.id} .agent-state`);

for (const width of [375, 1280])
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 900 }, locale: 'en-US' });

    test(`#2646 the person’s failed message stays theirs after the agent’s wake went well (${width} px)`, async ({ page }) => {
      const r = roomOf(`Person failed ${width}`);
      held.scripts.set(r.se.id, fails);
      app.rt.sendMessage(r.t.id, { text: '@researcher which dates are riskiest?' });
      await expect.poll(r.state, { message: 'the failed turn' }).toBe('failed');
      await r.wake((ctx) => ctx.text('Checked: the run is fine.'));
      await expect.poll(r.state, { message: 'the wake went well' }).toBe('needs');
      await page.goto(`${app.origin}/#/t/${r.t.id}`);
      await synced(page, app);
      await expect(words(page, r.se)).toHaveText(' · needs you');
      const callout = page.locator(`#main [data-key="${r.failedReply().id}"] .callout`);
      await expect(callout).toHaveAttribute('role', 'alert');
      await expect(callout.getByRole('button')).toHaveText(['Retry', 'Dismiss']);
    });

    test(`#2646 a failure of the agent’s own wake ends once its next wake goes well (${width} px)`, async ({ page }) => {
      const r = roomOf(`Wake failed ${width}`);
      await r.wake(fails);
      await expect.poll(r.state, { message: 'the failed wake' }).toBe('failed');
      await expect.poll(() => r.failedReply()?.ownWake, { message: 'marked its own wake’s' }).toBe(true);
      await r.wake((ctx) => ctx.text('Checked: the run is fine.'));
      await expect.poll(r.state, { message: 'the next wake went well' }).toBe('idle');
      await page.goto(`${app.origin}/#/t/${r.t.id}`);
      await synced(page, app);
      await expect(words(page, r.se)).toHaveText(' · idle');
      const callout = page.locator(`#main [data-key="${r.failedReply().id}"] .callout`);
      await expect(callout.getByRole('button', { name: 'Retry' })).toBeVisible();
    });
  });
