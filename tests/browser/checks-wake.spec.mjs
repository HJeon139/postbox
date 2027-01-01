// schedule_wake { checks } (#1614): the room shows that an agent waits for a pull request’s checks or its review
// (#2643), not a time, with the time limit it falls back to and its Cancel. Once its checks end, or a review comes, its
// line says when it woke, and a new line says Postbox goes on watching the pull request (#2900). At 375 and 1280 px; the lagged run sets POSTBOX_STREAM_LAG.

import { expect, test } from '@playwright/test';
import { pollChecks } from '../../server/checks-wake.mjs';
import { scheduleWakeTool } from '../../server/schedule-tools.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { heldBackend } from './side-threads.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {ReturnType<typeof heldBackend>} */
let backend;
test.beforeAll(async () => {
  app = await startPostbox('checks-wake');
  backend = heldBackend(app);
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** A room whose agent waits on acme/web#12’s checks, with Postbox’s own reads of them held so the test makes each one. */
function waiting(title) {
  const { rt, store } = app;
  const researcher = Object.values(store.state.personas).find((p) => p.handle === 'researcher');
  const t = rt.createThread({ projectId: Object.values(store.state.projects)[0].id, title, personaIds: [researcher.id] });
  const [se] = arrange.sessionsIn(rt, t.id);
  const r = scheduleWakeTool(rt, se.id, { checks: 'https://github.com/acme/web/pull/12', note: 'Merge if green.' }, () => true);
  expect(r.ok, r.message).toBe(true);
  const sc = Object.values(store.state.schedules).find((x) => x.sessionId === se.id);
  clearTimeout(rt.timers.get(`${sc.id}:checks`));
  rt.timers.delete(`${sc.id}:checks`);
  return { t, se, sc };
}

for (const width of [375, 1280])
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 900 }, locale: 'en-US' });

    test(`a checks wake says what it waits for and its limit, and Cancel ends it (${width} px)`, async ({ page }) => {
      const { t, sc } = waiting(`Checks ${width}`);
      const clock = new Date(sc.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      const line = page.locator(`#main [data-key="${sc.itemId}"]`);
      await expect(line).toContainText(`will wake itself when acme/web#12’s checks end or it’s reviewed or relabeled, or at ${clock}`);
      await expect(line).toContainText('“Merge if green.”');
      await line.getByRole('button', { name: 'Cancel' }).click();
      await expect(line).toContainText('won’t wake itself (canceled)');
      expect(app.store.state.schedules[sc.id], 'the wake is gone').toBeUndefined();
    });

    test(`once the checks end, the line says when the agent woke (${width} px)`, async ({ page }) => {
      const { t, sc } = waiting(`Checks ended ${width}`);
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      const line = page.locator(`#main [data-key="${sc.itemId}"]`);
      await expect(line).toContainText('acme/web#12’s checks end');
      const passed = [{ name: 'build', bucket: 'pass', completedAt: new Date().toISOString() }];
      await pollChecks(app.rt, sc.id, arrange.fireWake, async () => ({ checks: passed, news: [] }));
      const at = app.store.items(t.id).find((i) => i.id === sc.itemId).at;
      expect(at, 'the line’s time is when the checks ended, not the limit').toBeLessThan(sc.at);
      const clock = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      await expect(line).toContainText(`woke itself at ${clock}`);
      await expect(line).not.toContainText('checks end');
    });

    test(`once a review arrives, the line says when the agent woke (${width} px)`, async ({ page }) => {
      const { t, sc } = waiting(`Reviewed ${width}`);
      await page.goto(`${app.origin}/#/t/${t.id}`);
      await synced(page, app);
      const line = page.locator(`#main [data-key="${sc.itemId}"]`);
      await expect(line).toContainText('acme/web#12’s checks end');
      const review = [{ kind: 'review', at: new Date().toISOString(), by: 'integrator', state: 'CHANGES_REQUESTED' }];
      await pollChecks(app.rt, sc.id, arrange.fireWake, async () => ({ checks: [{ name: 'build', bucket: 'pending' }], news: review }));
      const at = app.store.items(t.id).find((i) => i.id === sc.itemId).at;
      expect(at, 'the line’s time is when the review came, not the limit').toBeLessThan(sc.at);
      const clock = new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
      await expect(line).toContainText(`woke itself at ${clock}`);
      await expect(line).not.toContainText('checks end');
    });
  });

/** What a read finds of a pull request whose one check has just passed. */
const passed = (state) => async () => ({ checks: [{ name: 'build', bucket: 'pass', completedAt: new Date().toISOString() }], news: [], state });

/** A room whose agent’s checks passed and whose turn has ended, open on the page: what watches the pull request now, and its line. */
async function watched(page, title) {
  const { t, se, sc } = waiting(title);
  backend.scripts.set(se.id, (ctx) => ctx.text('Labeled it ready.'));
  await pollChecks(app.rt, sc.id, arrange.fireWake, passed('OPEN'));
  const follow = () => Object.values(app.store.state.schedules).find((x) => x.sessionId === se.id && x.checks?.follow);
  await expect.poll(() => Boolean(follow()?.itemId)).toBe(true);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const line = page.locator(`#main [data-key="${follow().itemId}"]`);
  await expect(line).toContainText('is watching acme/web#12, and wakes at a review, a label change or new check results');
  return { id: follow().id, line, se };
}

for (const width of [375, 1280])
  test.describe(`${width} px, after the turn`, () => {
    test.use({ viewport: { width, height: 900 }, locale: 'en-US' });

    test(`a line says the pull request stays watched, until it merges (${width} px)`, async ({ page }) => {
      const { id, line } = await watched(page, `Merged ${width}`);
      await pollChecks(app.rt, id, arrange.fireWake, passed('MERGED'));
      await expect(line).toContainText('stopped watching acme/web#12: it was merged or closed, or a week passed');
      await expect(line.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    });

    test(`the agent’s own wait takes the watch’s place, and its line says so, not that it was canceled (${width} px)`, async ({ page }) => {
      const { line, se } = await watched(page, `Replaced ${width}`);
      expect(scheduleWakeTool(app.rt, se.id, { checks: 'acme/web#12' }, () => true).ok).toBe(true);
      await expect(line).toContainText('stopped watching acme/web#12: its own wait took over');
      await expect(line).not.toContainText('canceled');
      await expect(line.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
      await expect(page.locator('#main').getByText('will wake itself when acme/web#12’s checks end')).toBeVisible();
    });

    test(`its Cancel ends the watch (${width} px)`, async ({ page }) => {
      const { id, line } = await watched(page, `Unwatched ${width}`);
      await line.getByRole('button', { name: 'Cancel' }).click();
      await expect(line).toContainText('won’t wake itself (canceled)');
      expect(app.store.state.schedules[id], 'nothing watches it any more').toBeUndefined();
    });
  });
