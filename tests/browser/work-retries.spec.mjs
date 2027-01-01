// Work retry bounds, pane-close cancellation, in-flight refresh coalescing, and single Retry notices (#2194).

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { seedCostRoom, TURNS } from './work-cost-fixture.mjs';
import { countLoads, runRetries } from './work-retries-clock.mjs';

let app;
let convId;
test.beforeAll(async () => {
  app = await startPostbox('work-retries', { demo: false });
  convId = seedCostRoom(app);
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('#2194 closing the Work pane cancels pending overview retries', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/);
  await page.clock.install();
  let overviewCalls = 0;
  /** @type {(() => void) | undefined} */
  let releaseFirst;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has('overview')) {
      if (++overviewCalls === 1) await new Promise((done) => (releaseFirst = () => done(undefined)));
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect.poll(() => Boolean(releaseFirst)).toBe(true);
  // The clock pauses before the first read fails, so its 500 ms retry can’t fire in real time before the close (it did
  // on a loaded CI runner, batch #2203). 60 s ahead of the page’s clock, so pauseAt never goes back; no retry is due yet.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  releaseFirst?.();
  await page.clock.runFor(100);
  expect(overviewCalls).toBe(1);
  // Close the Work pane before the first 500 ms retry fires, then advance past all retry delays.
  await page.getByRole('button', { name: 'Close Work' }).click();
  await page.clock.runFor(10_000);
  expect(overviewCalls).toBe(1);
});

test('#2194 exhausted turn retries stop at the bound and show one Retry notice in the transcript', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/, { times: 5 });
  await page.clock.install();
  await countLoads(page);
  let unavailable = true;
  let attempts = 0;
  /** @type {(() => void) | undefined} */
  let releaseFirst;
  const turn = `tu_${TURNS - 1}`;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (unavailable && query.getAll('turn').includes(turn)) {
      if (++attempts === 1) await new Promise((done) => (releaseFirst = () => done(undefined)));
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}`);
  const command = page.locator(`[id="wl-${turn}-wc_${TURNS - 1}_0"]`);
  await expect.poll(() => Boolean(releaseFirst)).toBe(true);
  // Paused before the first read fails, so its retries run only as this spec moves the clock: in real time all four
  // could go before a slow runner’s first look (#2827).
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  releaseFirst?.();
  // Once the failure is handled, a frame paints the list, so the notice it doesn’t show yet is a finding.
  await expect.poll(() => page.evaluate(() => globalThis.turnLoads), { message: 'read 1 has failed' }).toBe(1);
  await page.clock.runFor(100);
  expect(attempts).toBe(1);
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(0);
  // Exhaust all 4 automatic retries (500 + 1000 + 2000 + 4000 ms). The notice shows once the last has failed with no
  // retry left to run, in a frame of the resumed clock; then verify no further retries fire.
  await runRetries(page, () => attempts);
  await page.clock.resume();
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(1);
  await page.clock.runFor(5000);
  expect(attempts).toBe(5);
  // Clicking Retry hides the notice immediately while the manual retry is in flight (`running ||`), then draws rows.
  let releaseManual;
  unavailable = false;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.getAll('turn').includes(turn)) {
      await new Promise((resolve) => (releaseManual = resolve));
      await route.continue();
    } else await route.continue();
  });
  await page.locator('.work-list-turn').getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => Boolean(releaseManual)).toBe(true);
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(0);
  releaseManual();
  await expect(command).toBeVisible();
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(0);
});

test('#2194 a refresh asked for while an overview read is in flight runs after it settles', async ({ page }) => {
  await page.clock.install();
  const turnId = `tu_${TURNS - 1}`;
  const { store } = app;
  let reads = 0;
  let releaseSecond;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.has('overview')) return route.continue();
    reads++;
    if (reads === 2) await new Promise((resolve) => (releaseSecond = resolve));
    await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect(page.locator('#wc-files-h')).toBeVisible();
  await synced(page, app);
  expect(reads).toBe(1);
  // Trigger read #2 and hold it in flight; trigger another turn-end refresh while #2 is pending.
  store.emit('work.patch', { convId, id: turnId, patch: { status: 'done' } });
  await page.clock.runFor(900);
  await expect.poll(() => reads).toBe(2);
  store.emit('work.patch', { convId, id: turnId, patch: { status: 'done' } });
  await page.clock.runFor(900);
  expect(reads).toBe(2);
  releaseSecond();
  await expect.poll(() => reads).toBe(3);
});

test('#2194 a retry scheduled for a room no longer held does not fire', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/);
  await page.clock.install();
  let calls = 0;
  /** @type {(() => void) | undefined} */
  let releaseFirst;
  const turn = `tu_${TURNS - 1}`;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.getAll('turn').includes(turn)) {
      if (++calls === 1) await new Promise((done) => (releaseFirst = () => done(undefined)));
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}`);
  await expect.poll(() => Boolean(releaseFirst)).toBe(true);
  // Paused before the read fails, as in the first case, so the retry can’t fire in real time before the cache is dropped.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  releaseFirst?.();
  await page.clock.runFor(100);
  expect(calls).toBe(1);
  // Drop the room’s cache before the 500 ms retry fires; advancing the clock must not retry it.
  await page.evaluate(
    (id) => Promise.all([import('/app/js/client.mjs'), import('/app/js/work-cache.mjs')]).then(([{ client }, { forgetWork }]) => forgetWork(client.state, id)),
    convId,
  );
  await page.clock.runFor(10_000);
  expect(calls).toBe(1);
});

test('#2194 closing the Work pane while a retry read is in flight starts no new retry', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/, { times: 2 });
  await page.clock.install();
  await countLoads(page);
  let overviewCalls = 0;
  let releaseFirst;
  let releaseRetry;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.has('overview')) return route.continue();
    overviewCalls++;
    if (overviewCalls === 1) await new Promise((resolve) => (releaseFirst = resolve));
    if (overviewCalls === 2) await new Promise((resolve) => (releaseRetry = resolve));
    await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect.poll(() => Boolean(releaseFirst)).toBe(true);
  // Paused before the first read fails, as in the first case, so its retry can’t run before the first look (#2829).
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  releaseFirst();
  expect(overviewCalls).toBe(1);
  // Run to the 500 ms retry and hold its request in flight, then close the pane and let it fail.
  await runRetries(page, () => overviewCalls, [500], 'overviewLoads');
  await page.getByRole('button', { name: 'Close Work' }).click();
  // The page has the failed answer before its clock runs: a late one would start its retry after the check.
  const failed = page.waitForResponse((r) => r.status() === 502);
  releaseRetry();
  await (await failed).finished();
  await page.evaluate(() => undefined);
  await page.clock.runFor(10_000);
  expect(overviewCalls).toBe(2);
});

test('#2194 reopening the Work pane while a canceled overview read is in flight starts a fresh read', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/);
  let overviewCalls = 0;
  let releaseFirst;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.has('overview')) return route.continue();
    overviewCalls++;
    if (overviewCalls === 1) {
      await new Promise((resolve) => (releaseFirst = resolve));
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect.poll(() => Boolean(releaseFirst)).toBe(true);
  await page.getByRole('button', { name: 'Close Work' }).click();
  await page.getByRole('button', { name: /^Work\b/ }).click();
  releaseFirst();
  await expect(page.locator('#wc-files-h')).toBeVisible();
  expect(overviewCalls).toBe(2);
});

test('#2194 closing the Work pane leaves failing transcript turn retries running', async ({ page }) => {
  allowPageError(page, /502 \(Bad Gateway\)/);
  await page.clock.install();
  await countLoads(page);
  let turnCalls = 0;
  let releaseFirst;
  const turn = `tu_${TURNS - 1}`;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.getAll('turn').includes(turn) && ++turnCalls === 1) {
      await new Promise((resolve) => (releaseFirst = resolve));
      return route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    }
    await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect(page.locator('#wc-files-h')).toBeVisible();
  await expect.poll(() => Boolean(releaseFirst)).toBe(true);
  // Jump 60 s ahead of the page’s clock so pauseAt never fast-forwards to the past; this fires any timer due in that
  // minute at once, on purpose (the turn retry timer isn’t scheduled until releaseFirst() delivers the 502).
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  releaseFirst();
  await page.clock.runFor(100);
  expect(turnCalls).toBe(1);
  await page.getByRole('button', { name: 'Close Work' }).click();
  await runRetries(page, () => turnCalls, [500]);
  await page.clock.resume();
  await expect(page.locator(`[id="wl-${turn}-wc_${TURNS - 1}_0"]`)).toBeVisible();
});

// Found in the integrator’s review of #2195: closing the pane cancels its own reads, never a transcript turn’s read still
// in flight, whose answer would then be dropped as stale and its rows never drawn.
test('#2194 closing the Work pane while a transcript turn read is in flight leaves that read to land', async ({ page }) => {
  const turn = `tu_${TURNS - 1}`;
  /** @type {(() => void) | undefined} */
  let release;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.getAll('turn').includes(turn) && !release) await new Promise((done) => (release = () => done(undefined)));
    await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect(page.locator('#wc-files-h')).toBeVisible();
  await expect.poll(() => Boolean(release), { message: 'the newest turn’s read is held in flight' }).toBe(true);
  await page.getByRole('button', { name: 'Close Work' }).click();
  release?.();
  await expect(page.locator(`[id="wl-${turn}-wc_${TURNS - 1}_0"]`), 'its row lands once the read answers').toBeVisible();
});

test('#2194 a failed batch whose newest turn has only a record still shows one Retry notice', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/, { times: 5 });
  await page.clock.install();
  await countLoads(page);
  // Seed a newest agent reply with steps (recordWords) and no `work` line so it joins the batch without a Work list.
  const se = Object.values(app.store.state.sessions).find((s) => s.threadId === convId);
  arrange.post(app.rt, convId, {
    kind: 'agent',
    personaId: se.personaId,
    handle: se.handle,
    turnId: 'tu_rec_only',
    text: 'Checked the room.',
    status: 'done',
    activity: { steps: [{ tool: 'read_conversation', label: 'Read conversation', state: 'done', at: 1 }] },
  });
  let attempts = 0;
  let lastBatch = [];
  /** @type {(() => void) | undefined} */
  let releaseFirst;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const turns = new URL(route.request().url()).searchParams.getAll('turn');
    if (turns.length) {
      lastBatch = turns;
      if (++attempts === 1) await new Promise((done) => (releaseFirst = () => done(undefined)));
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}`);
  await expect.poll(() => Boolean(releaseFirst)).toBe(true);
  // Paused before the first read fails, as in the exhausted-retries case (#2827).
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  releaseFirst?.();
  await page.clock.runFor(100);
  expect(attempts).toBe(1);
  expect(lastBatch.at(-1)).toBe('tu_rec_only');
  await runRetries(page, () => attempts);
  await page.clock.resume();
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(1);
  await page.clock.runFor(5000);
  expect(attempts).toBe(5);
});
