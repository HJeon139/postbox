// A page left open while Postbox finishes and another build starts (#2898, designs/architecture/live-update.md): a real
// stop and start on one data folder and port. What the page keeps over a load by itself: page-version.spec.mjs.

import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { finishTurns } from '../../server/finish-turns.mjs';
import { start } from '../../server/index.mjs';
import * as arrange from '../arrange.mjs';
import { allowPageError, failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let old;
/** @type {Awaited<ReturnType<typeof start>> | undefined} */
let next;
test.beforeAll(async () => {
  old = await startPostbox('finish-update', { demo: false });
});
test.afterAll(async () => {
  await next?.close();
  await old?.stop();
});
failOnPageErrors(test);

/** A room on the old build: one agent in a turn that ends when told, and one idle. */
async function room() {
  /** @type {any} */ (old.rt.config).build = { version: '0.0.1', commit: null };
  let end = () => {};
  const mock = /** @type {any} */ (arrange.adapter(old.rt, 'mock'));
  mock.deliver = (/** @type {any} */ _se, /** @type {any} */ _m, /** @type {any} */ c) =>
    new Promise((r) => {
      end = () => r(c.text('The work is done.'));
    });
  const [worker, idle] = ['worker', 'idle'].map((handle) => old.rt.createPersona({ handle, backend: 'mock' }));
  old.store.emit('project', { id: 'p1', name: 'P', folder: old.root });
  const t = old.rt.createThread({ projectId: 'p1', title: 'Room', personaIds: [worker.id, idle.id] });
  old.rt.sendMessage(t.id, { text: '@worker the long work' });
  await expect.poll(() => arrange.liveTurns(old.rt)).toBe(1);
  return { t, end: () => end() };
}

async function openRoom(page) {
  const { t, end } = await room();
  await page.clock.install();
  await page.goto(`${old.origin}/#/t/${t.id}`);
  await synced(page, old);
  const idle = arrange.agentIn(old.rt, t.id, 'idle');
  return { t, end, state: page.locator(`#agent-row-${idle.id} .agent-state`) };
}

/** Give the page a quiet interval to load the new build, through the navigation it starts itself. */
async function loadedBuild(page) {
  await page.clock.fastForward(31_000).catch(() => {});
  return page
    .locator('html')
    .getAttribute('data-build')
    .catch(() => null);
}

test('a message sent while it finishes waits in sight, and is answered after the update, with the words not sent still there', async ({ page }) => {
  const { t, end, state } = await openRoom(page);
  const composer = page.locator('#composer-input');
  const live = page.locator('#live');
  await test.step('a message queued behind a turn still says so', async () => {
    await composer.fill('@worker one more thing');
    await page.keyboard.press('Enter');
    await expect(live).toHaveText('Queued. It sends when the agent finishes.');
    await expect(page.getByRole('button', { name: '1 message queued for worker' })).toBeVisible();
    await expect(state).toHaveText('· idle');
  });

  const finished = finishTurns(old.rt, { everyMs: 20 });
  await composer.fill('@idle what is 12 times 12?');
  await page.keyboard.press('Enter');
  await synced(page, old);
  await expect(page.getByRole('button', { name: '1 message queued for idle' })).toBeVisible();
  const wait = 'Postbox is updating. Messages arrive after it restarts.';
  await test.step('the open page says why the message waits, in the row and out loud', async () => {
    await expect.soft(live).toHaveText(`Queued. ${wait}`);
    await expect.soft(state).toHaveText(wait);
    await expect.soft(state).not.toHaveClass(/sr-only/);
  });
  await test.step('a page opened during the update shows the wait before the stream connects', async () => {
    const { promise, resolve } = Promise.withResolvers();
    await page.route('**/api/stream?**', async (route) => {
      await promise;
      await route.continue();
    });
    await page.reload();
    await expect.soft(state).toHaveText(wait);
    resolve();
    await synced(page, old);
  });
  await composer.fill('Half a thought');
  end();
  await finished;
  allowPageError(page, /ERR_CONNECTION|ERR_INCOMPLETE|Failed to load resource/, { times: 50 });
  await old.close();

  next = await start({ port: Number(new URL(old.origin).port), dataDir: join(old.root, 'data'), quiet: true, claudeHome: old.root });
  const { version } = /** @type {any} */ (next.rt.config).build;
  await expect.poll(() => loadedBuild(page), { timeout: 15_000 }).toContain(version);
  await synced(page, next);
  await expect(composer).toHaveValue('Half a thought');
  await expect(state).toHaveText('· idle');
  await expect(page.locator('#main')).toContainText('The work is done.');
  const answers = () =>
    next?.store
      .items(t.id)
      .filter((i) => i.kind === 'agent' && i.handle === 'idle')
      .map((i) => i.status);
  await expect.poll(answers, { message: 'one answer, and no second' }).toEqual(['done']);
});
