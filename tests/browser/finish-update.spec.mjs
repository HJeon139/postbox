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

/** A room on the old build: one agent in a turn that ends when told, plus idle, job and failed agents. */
async function room() {
  /** @type {any} */ (old.rt.config).build = { version: '0.0.1', commit: null };
  let end = () => {};
  const mock = /** @type {any} */ (arrange.adapter(old.rt, 'mock'));
  mock.deliver = (/** @type {any} */ _se, /** @type {any} */ _m, /** @type {any} */ c) =>
    new Promise((r) => {
      end = () => r(c.text('The work is done.'));
    });
  const [worker, idle, runner, broken] = ['worker', 'idle', 'runner', 'broken'].map((handle) => old.rt.createPersona({ handle, backend: 'mock' }));
  old.store.emit('project', { id: 'p1', name: 'P', folder: old.root });
  const t = old.rt.createThread({ projectId: 'p1', title: 'Room', personaIds: [worker.id, idle.id, runner.id, broken.id] });
  const runnerSe = arrange.agentIn(old.rt, t.id, 'runner');
  arrange.setSession(old.rt, runnerSe.id, {
    state: 'idle',
    currentStep: '',
    jobs: [{ id: 'job-1', sessionId: runnerSe.id, label: 'Build the index', command: 'npm run build', state: 'running', kept: true, startedAt: Date.now() }],
  });
  const brokenSe = arrange.agentIn(old.rt, t.id, 'broken');
  arrange.setSession(old.rt, brokenSe.id, { state: 'failed' });
  old.rt.sendMessage(t.id, { text: '@worker the long work' });
  await expect.poll(() => arrange.liveTurns(old.rt)).toBe(1);
  return { t, end: () => end() };
}

async function openRoom(page) {
  const { t, end } = await room();
  await page.clock.install();
  await page.goto(`${old.origin}/#/t/${t.id}`);
  await synced(page, old);
  const stateOf = (handle) => page.locator(`#agent-row-${arrange.agentIn(old.rt, t.id, handle).id} .agent-state`);
  return { t, end, state: stateOf('idle'), runnerState: stateOf('runner'), brokenState: stateOf('broken') };
}

/** Give the page a quiet interval to load the new build, through the navigation it starts itself. */
async function loadedBuild(page) {
  await page.clock.fastForward(31_000).catch(() => {});
  return page
    .locator('html')
    .getAttribute('data-build')
    .catch(() => null);
}

const UPDATE_WAIT = 'Postbox is updating. Messages arrive after it restarts.';

/** Checks that every listed agent row shows the update wait visibly. */
async function expectWaitShown(rows) {
  for (const row of rows) {
    await expect.soft(row).toHaveText(UPDATE_WAIT);
    await expect.soft(row).not.toHaveClass(/sr-only/);
  }
}

/** Reloads while the stream is held back, then lets it connect and checks the rows on both sides. */
async function reloadDuringUpdate(page, rows) {
  const { promise, resolve } = Promise.withResolvers();
  await page.route('**/api/stream?**', async (route) => {
    await promise;
    await route.continue();
  });
  await page.reload();
  await expectWaitShown(rows);
  resolve();
  await synced(page, old);
  await expectWaitShown(rows);
}

test('a message sent while it finishes waits in sight, and is answered after the update, with the words not sent still there', async ({ page }) => {
  const { t, end, state, runnerState, brokenState } = await openRoom(page);
  const composer = page.locator('#composer-input');
  const live = page.locator('#live');
  const waitingRows = [state, runnerState, brokenState];
  await test.step('a message queued behind a turn still says so', async () => {
    await composer.fill('@worker one more thing');
    await page.keyboard.press('Enter');
    await expect(live).toHaveText('Queued. It sends when the agent finishes.');
    await expect(page.getByRole('button', { name: '1 message queued for worker' })).toBeVisible();
    await expect(state).toHaveText('· idle');
    await expect(runnerState).toHaveText('· waiting on a job: Build the index');
    await expect(brokenState).toHaveText('· failed');
  });

  const finished = finishTurns(old.rt, { everyMs: 20 });
  await test.step('the open page says why the message waits, in the row and out loud, for idle, job and failed agents', async () => {
    for (const [handle, text, row] of [
      ['idle', '@idle what is 12 times 12?', state],
      ['runner', '@runner check the build', runnerState],
      ['broken', '@broken try again', brokenState],
    ]) {
      await composer.fill(text);
      await page.keyboard.press('Enter');
      await synced(page, old);
      await expect(page.getByRole('button', { name: `1 message queued for ${handle}` })).toBeVisible();
      await expect.soft(live).toHaveText(`Queued. ${UPDATE_WAIT}`);
      await expectWaitShown([row]);
    }
  });
  await test.step('a page opened during the update shows the wait before and after the stream connects', () => reloadDuringUpdate(page, waitingRows));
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
  for (const row of waitingRows) await expect(row).toHaveText('· idle');
  await expect(page.locator('#main')).toContainText('The work is done.');
  const answers = () =>
    next?.store
      .items(t.id)
      .filter((i) => i.kind === 'agent' && i.handle === 'idle')
      .map((i) => i.status);
  await expect.poll(answers, { message: 'one answer, and no second' }).toEqual(['done']);
});
