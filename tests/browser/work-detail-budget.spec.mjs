// #2152: Work’s first read is bounded by what the person can see, even in a long room.
import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

failOnPageErrors(test);
test.use({ trace: 'off' });

for (const size of [3_000, 30_000]) {
  test(`opening Work at ${size} items reads one bounded window and scrolls to older commands`, async ({ page }) => {
    test.setTimeout(120_000);
    const app = await startPostbox('work-detail-budget', { demo: false });
    try {
      const persona = app.rt.createPersona({ handle: 'builder' });
      const projectId = 'pr_work_budget';
      app.store.emit('project', { id: projectId, name: 'Work budget', folder: app.root });
      const room = app.rt.createThread({ projectId, title: 'Work budget', personaIds: [persona.id] }).id;
      const session = arrange.agentIn(app.rt, room);
      seedBigRoom(
        app.store,
        room,
        { count: size, handles: [persona.handle], work: true },
        { [persona.handle]: { sessionId: session.id, personaId: persona.id } },
      );
      await app.store.flush();
      await measure(page, app, room, size);
    } finally {
      await page.close();
      await app.stop();
    }
  });
}

async function measure(page, app, room, items) {
  const state = [];
  const reads = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname === '/api/state') state.push(response);
    if (url.pathname.startsWith(`/api/threads/${room}/work`) && !['turn', 'entry', 'ref'].some((key) => url.searchParams.has(key))) reads.push(response);
  });
  await page.goto(`${app.origin}/#/t/${room}`);
  await synced(page, app);
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const compact = page.locator('#wc-files-h');
  await expect(compact).toBeVisible();
  const pane = await totals(reads.splice(0));
  await page.locator('#work-full').click();
  const commands = page.locator('#work-commands details.work-item');
  await expect(commands).toHaveCount(50);
  const full = await totals(reads.splice(0));
  console.log(JSON.stringify({ items, entries: app.store.state.work[room].length, state: await totals(state), pane, full }));
  expect(pane).toMatchObject({ requests: 1 });
  expect(pane.bytes).toBeLessThan(25_000);
  expect(full).toMatchObject({ requests: 1 });
  expect(full.bytes).toBeLessThan(185_000);

  const older = page.locator('#work-above-commands');
  await older.scrollIntoViewIfNeeded();
  expect(reads).toHaveLength(0);
  await older.hover();
  await page.mouse.wheel(0, 24);
  await expect(commands).toHaveCount(100);
  await expect.poll(() => reads.length).toBe(1);
  expect(new URL(reads[0].url()).searchParams.get('detail')).toBe('commands');
  expect((await totals(reads)).bytes).toBeLessThan(45_000);
}

async function totals(responses) {
  const sizes = await Promise.all(responses.map((response) => response.request().sizes()));
  return { requests: sizes.length, bytes: sizes.reduce((n, size) => n + size.responseBodySize, 0) };
}
