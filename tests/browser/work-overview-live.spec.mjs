// Compact Work applies the live stream without re-reading the historical summary on routine commands.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { seedCostRoom, TURNS } from './work-cost-fixture.mjs';

let app;
test.beforeAll(async () => {
  app = await startPostbox('work-overview-live', { demo: false });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('a command’s start and failure draw in Work without refetching its overview', async ({ page }) => {
  const convId = seedCostRoom(app);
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
