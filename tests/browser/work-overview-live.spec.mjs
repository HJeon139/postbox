// Compact Work applies the live stream without re-reading the historical summary on routine commands.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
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
  expect(reads).toBe(1);
  store.emit('work.patch', { convId, id: turnId, patch: { status: 'done' } });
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
