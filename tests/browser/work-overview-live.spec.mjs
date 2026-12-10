// Compact Work applies the live stream without re-reading the historical summary on routine commands.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { seedCostRoom, TURNS } from './work-cost-fixture.mjs';

let app;
let convId;
test.beforeAll(async () => {
  app = await startPostbox('work-overview-live', { demo: false });
  convId = seedCostRoom(app);
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('a command’s start and failure draw in Work without refetching its overview', async ({ page }) => {
  await page.clock.install();
  const turnId = `tu_${TURNS - 1}`;
  const { store } = app;
  let reads = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).searchParams.has('overview')) reads++;
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect(page.locator('#wc-files-h')).toBeVisible();
  await synced(page, app);
  const id = 'wc_incremental';
  const command = 'npm run verify';
  store.emit('work.add', { convId, entry: { kind: 'command', id, turnId, handle: 'builder', command, state: 'running' } });
  store.emit('work.patch', { convId, id, patch: { state: 'failed', exit: 42 } });
  await expect(page.locator('#wc-commands-h').locator('..')).toContainText(command);
  await expect(page.locator('#wc-commands-h').locator('..')).toContainText('Exit 42');
  // Wait past the 800 ms debounce so a buggy refetch-on-every-event would fire before this assertion.
  await page.clock.runFor(1_200);
  expect(reads).toBe(1);
  // A turn-end patch triggers a debounced refresh: not immediately (400 ms), then once past 800 ms.
  store.emit('work.patch', { convId, id: turnId, patch: { status: 'done' } });
  await page.clock.runFor(400);
  expect(reads).toBe(1);
  await page.clock.runFor(600);
  await expect.poll(() => reads).toBe(2);
});

test('a backlog work.patch without prior for an unheld turn refreshes the overview to server totals', async ({ page }) => {
  const { store } = app;
  let reads = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).searchParams.has('overview')) reads++;
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect(page.locator('#wc-files-h')).toBeVisible();
  await synced(page, app);
  expect(reads).toBe(1);

  // Drop the stream cleanly so the patch lands in the store’s backlog (which carries no `prior`) and arrives on reconnect.
  const drop = (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' });
  await page.route('**/api/stream*', drop);
  await page.evaluate(() => import('/app/js/client.mjs').then((m) => m.connect()));
  store.emit('work.patch', { convId, id: 'tu_0', patch: { ms: 600_000, toolCalls: 50, costUsd: 12.34, tokens: { input: 50_000, output: 10_000 } } });
  await page.unroute('**/api/stream*', drop);
  await page.evaluate(() => import('/app/js/client.mjs').then((m) => m.connect()));

  await expect.poll(() => reads).toBe(2);
  await expect
    .poll(() => page.evaluate((id) => import('/app/js/work-load.mjs').then((m) => m.workOverview(id)?.effort?.costUsd), convId))
    .toBeCloseTo(12.34, 2);
});

test('#2112 a steady stream of turn-end patches refreshes the overview at the 2 s cap instead of starving', async ({ page }) => {
  await page.clock.install();
  const turnId = `tu_${TURNS - 1}`;
  const { store } = app;
  let reads = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).searchParams.has('overview')) reads++;
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect(page.locator('#wc-files-h')).toBeVisible();
  await synced(page, app);
  expect(reads).toBe(1);
  // Jump 60 s ahead of the page’s clock so pauseAt never fast-forwards to the past; this fires any timer due in that
  // minute at once, on purpose (none of the overview refresh timers exist yet).
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  // Emit a turn-end patch every 500 ms (shorter than the 800 ms debounce); the 2 s cap must force a refresh at 2 000 ms.
  for (let i = 0; i < 4; i++) {
    store.emit('work.patch', { convId, id: turnId, patch: { status: 'done' } });
    await synced(page, app);
    await page.clock.runFor(500);
    if (i < 3) expect(reads).toBe(1);
  }
  await expect.poll(() => reads, { timeout: 1000 }).toBe(2);
});

test('#2194 closing the Work pane cancels pending overview retries', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/);
  await page.clock.install();
  let overviewCalls = 0;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.has('overview')) {
      overviewCalls++;
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect.poll(() => overviewCalls).toBe(1);
  // Close the Work pane before the first 500 ms retry fires, then advance past all retry delays.
  await page.getByRole('button', { name: 'Close Work' }).click();
  await page.clock.runFor(10_000);
  expect(overviewCalls).toBe(1);
});

test('#2194 exhausted turn retries stop at the bound and show one Retry notice in the transcript', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/, { times: 5 });
  await page.clock.install();
  let unavailable = true;
  let attempts = 0;
  const turn = `tu_${TURNS - 1}`;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (unavailable && query.getAll('turn').includes(turn)) {
      attempts++;
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}`);
  const command = page.locator(`[id="wl-${turn}-wc_${TURNS - 1}_0"]`);
  await expect.poll(() => attempts).toBe(1);
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(0);
  // Exhaust all 4 automatic retries (500 + 1000 + 2000 + 4000 ms), then verify no further retries fire.
  for (const step of [500, 1000, 2000, 4000, 5000]) await page.clock.runFor(step);
  expect(attempts).toBe(5);
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(1);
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
  const turn = `tu_${TURNS - 1}`;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.getAll('turn').includes(turn)) {
      calls++;
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}`);
  await expect.poll(() => calls).toBe(1);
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
  let overviewCalls = 0;
  let releaseRetry;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.has('overview')) return route.continue();
    overviewCalls++;
    if (overviewCalls === 2) await new Promise((resolve) => (releaseRetry = resolve));
    await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect.poll(() => overviewCalls).toBe(1);
  // Advance to the 500 ms retry and hold its request in flight, then close the pane and let it fail.
  await page.clock.runFor(500);
  await expect.poll(() => overviewCalls).toBe(2);
  await page.getByRole('button', { name: 'Close Work' }).click();
  releaseRetry();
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
  allowPageError(page, /502|Failed to load resource/);
  await page.clock.install();
  let turnCalls = 0;
  const turn = `tu_${TURNS - 1}`;
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.getAll('turn').includes(turn)) {
      turnCalls++;
      if (turnCalls === 1) return route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    }
    await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}?work`);
  await expect(page.locator('#wc-files-h')).toBeVisible();
  await expect.poll(() => turnCalls).toBe(1);
  await page.getByRole('button', { name: 'Close Work' }).click();
  await page.clock.runFor(600);
  await expect.poll(() => turnCalls).toBe(2);
  await expect(page.locator(`[id="wl-${turn}-wc_${TURNS - 1}_0"]`)).toBeVisible();
});

test('#2194 a failed batch whose newest turn has only a record still shows one Retry notice', async ({ page }) => {
  allowPageError(page, /502|Failed to load resource/, { times: 5 });
  await page.clock.install();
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
  await page.route(`**/api/threads/${convId}/work?**`, async (route) => {
    const turns = new URL(route.request().url()).searchParams.getAll('turn');
    if (turns.length) {
      attempts++;
      lastBatch = turns;
      await route.fulfill({ status: 502, json: { error: 'Work temporarily unavailable' } });
    } else await route.continue();
  });
  await page.goto(`${app.origin}/#/t/${convId}`);
  await expect.poll(() => attempts).toBe(1);
  expect(lastBatch.at(-1)).toBe('tu_rec_only');
  for (const step of [500, 1000, 2000, 4000]) await page.clock.runFor(step);
  expect(attempts).toBe(5);
  await expect(page.locator('.work-list-turn').getByText('Work couldn’t load.')).toHaveCount(1);
});
